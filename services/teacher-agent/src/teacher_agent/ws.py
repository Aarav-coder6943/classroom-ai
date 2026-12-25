"""Classroom WebSocket channel.

Text-based protocol (see `protocol.py`): the browser sends transcripts from
its speech recognition, the server streams the teacher's reply plus structured
whiteboard/gesture events, and a student interruption cancels the in-flight
turn immediately. Audio itself is never uploaded or stored — speech synthesis
happens in the browser.
"""

from __future__ import annotations

import asyncio
import json
import logging

from fastapi import WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from .agent import TeacherAgent
from .auth import AuthError, authenticate
from .config import Settings
from .memory import ConversationStore, SessionState
from .protocol import (
    ClientEvent,
    ErrorEvent,
    Hello,
    Interrupt,
    Ping,
    Pong,
    ServerEvent,
    SessionReady,
    TurnCancelled,
    UserInterim,
    UserMessage,
    encode,
)
from .providers import get_provider
from exam_engine import ExamState

logger = logging.getLogger(__name__)

HELLO_TIMEOUT_SECONDS = 15


class ClassroomChannel:
    def __init__(
        self,
        websocket: WebSocket,
        settings: Settings,
        store: ConversationStore,
        exam_sessions: dict | None = None,
        exam_timers: dict | None = None,
    ) -> None:
        self.ws = websocket
        self.settings = settings
        self.store = store
        self.exam_sessions = exam_sessions or {}
        self.exam_timers = exam_timers or {}
        self.provider = get_provider(settings)
        self._send_lock = asyncio.Lock()
        self._state: SessionState | None = None
        self._student_id: str | None = None
        self._turn_task: asyncio.Task | None = None
        self._turn_cancel: asyncio.Event | None = None

    # ------------------------------------------------------------------
    async def _send(self, event: ServerEvent) -> None:
        async with self._send_lock:
            await self.ws.send_text(encode(event))

    async def _fail(self, code: str, message: str, recoverable: bool = True) -> None:
        await self._send(ErrorEvent(code=code, message=message, recoverable=recoverable))

    # ------------------------------------------------------------------
    async def run(self) -> None:
        try:
            hello = await asyncio.wait_for(self._receive_hello(), HELLO_TIMEOUT_SECONDS)
        except (asyncio.TimeoutError, WebSocketDisconnect):
            return
        except Exception:
            logger.exception("hello failed")
            return

        if hello is None:
            return

        try:
            identity = authenticate(hello.token, self.settings, student_id=hello.student_id)
        except AuthError as exc:
            await self._fail(exc.code, exc.message, recoverable=False)
            await self.ws.close(code=4401)
            return

        self._student_id = identity.sub

        if hello.protocol_version != 1:
            await self._fail(
                "protocol_version",
                f"Unsupported protocol version {hello.protocol_version}; server speaks 1.",
                recoverable=False,
            )
            await self.ws.close(code=4400)
            return

        state = self.store.create(
            student_id=identity.sub,
            mode=hello.mode,
            personality=hello.personality,
            subject_code=hello.subject_code,
            topic_id=hello.topic_id,
        )
        self._state = state
        logger.info(
            "classroom session %s started (student=%s mode=%s persona=%s provider=%s)",
            state.session_id, identity.sub, hello.mode.value,
            hello.personality.value, self.provider.is_configured(),
        )

        await self._send(
            SessionReady(
                session_id=state.session_id,
                mode=state.mode,
                personality=state.personality,
                teacher_name=self.settings.teacher_name,
                provider_configured=self.provider.is_configured(),
                history=[
                    {"role": m["role"], "text": m["text"]}  # type: ignore[misc]
                    for m in state.text_history()
                ],
                context=state.context(self.provider.is_configured()),
            )
        )

        try:
            while True:
                raw = await self.ws.receive_text()
                message = _parse_client_event(raw)
                if message is None:
                    continue
                if isinstance(message, Ping):
                    await self._send(Pong())
                elif isinstance(message, UserInterim):
                    continue  # live transcript is displayed client-side only
                elif isinstance(message, Interrupt):
                    self._cancel_active_turn()
                elif isinstance(message, UserMessage):
                    self._start_turn(message)
        except WebSocketDisconnect:
            pass
        finally:
            self._cancel_active_turn(drop=True)

    # ------------------------------------------------------------------
    async def _receive_hello(self) -> Hello | None:
        try:
            raw = await self.ws.receive_text()
        except WebSocketDisconnect:
            return None
        event = _parse_client_event(raw)
        if not isinstance(event, Hello):
            await self._fail("expected_hello", "First message must be 'hello'.", recoverable=False)
            await self.ws.close(code=4400)
            return None
        return event

    def _start_turn(self, message: UserMessage) -> None:
        state = self._state
        assert state is not None
        self._cancel_active_turn()  # new speech always supersedes the old turn

        cancel = asyncio.Event()
        self._turn_cancel = cancel

        agent = TeacherAgent(
            provider=self.provider,
            state=state,
            settings=self.settings,
            emit=self._send,
            is_cancelled=cancel.is_set,
            time_remaining=self._time_remaining,
        )

        async def run() -> None:
            try:
                await agent.handle_user_message(message.turn_id, message.text)
            except Exception:
                logger.exception("turn %s crashed", message.turn_id)
                await self._fail(
                    "internal_error",
                    "The teacher hit an unexpected error. Please try again.",
                )

        self._turn_task = asyncio.create_task(run())

    def _time_remaining(self) -> str | None:
        """Live remaining time for this student's active examination.

        The invigilator prompt previously showed 'unknown (not provided)'
        because this was never wired up; now it reads the server-authoritative
        timer directly, so the teacher states the real clock.
        """
        if not self.exam_sessions or not self.exam_timers or self._student_id is None:
            return None
        for session in reversed(list(self.exam_sessions.values())):
            if session.student_id != self._student_id:
                continue
            if session.state not in (ExamState.IN_PROGRESS, ExamState.ON_BREAK):
                continue
            timer = self.exam_timers.get(session.id)
            if timer is None:
                continue
            seconds = max(0, int(timer.status().remaining_seconds))
            return f"{seconds // 60}:{seconds % 60:02d}"
        return None

    def _cancel_active_turn(self, drop: bool = False) -> None:
        if self._turn_cancel is not None:
            self._turn_cancel.set()
        if drop and self._turn_task is not None:
            self._turn_task.cancel()
        self._turn_task = None
        self._turn_cancel = None


def _parse_client_event(raw: str) -> ClientEvent | None:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    try:
        # validate against each known model via the discriminated union
        from pydantic import TypeAdapter, ValidationError

        return TypeAdapter(ClientEvent).validate_python(data)
    except ValidationError:
        logger.debug("unrecognised client event: %s", str(data)[:200])
        return None


async def classroom_websocket(websocket: WebSocket) -> None:
    settings: Settings = websocket.app.state.settings
    store: ConversationStore = websocket.app.state.store
    exam_sessions = getattr(websocket.app.state, "exam_sessions", None)
    exam_timers = getattr(websocket.app.state, "exam_timers", None)
    await websocket.accept()
    channel = ClassroomChannel(
        websocket, settings, store,
        exam_sessions=exam_sessions, exam_timers=exam_timers,
    )
    await channel.run()
