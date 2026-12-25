"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import katex from "katex";
import {
  EXIT_DURATION_MS,
  autoYRange,
  revealDurationMs,
  sampleFunction,
  shapeTiming,
  type ContentCommand,
  type DiagramShape,
  type WhiteboardCommand,
} from "@classroom/whiteboard";
import { useBoardStore, type BoardItem } from "@/stores/boardStore";

// ---------------------------------------------------------------------------
// Reduced-motion preference (motion is decorative; content is always readable)
// ---------------------------------------------------------------------------

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

function cssVars(vars: Record<string, string>): CSSProperties {
  return vars as CSSProperties;
}

function isContentCommand(command: WhiteboardCommand): command is ContentCommand {
  return (
    command.kind === "write_equation" ||
    command.kind === "plot_graph" ||
    command.kind === "draw_diagram"
  );
}

// ---------------------------------------------------------------------------
// KaTeX rendering (server-safe: errors become visible text, never a crash)
// ---------------------------------------------------------------------------

function KaTeX({ latex }: { latex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        throwOnError: false,
        displayMode: true,
        strict: "ignore",
      });
    } catch (err) {
      return `<span class="mono">${escapeHtml(latex)} <em>(${err instanceof Error ? err.message : "unrenderable"})</em></span>`;
    }
  }, [latex]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// ---------------------------------------------------------------------------
// Graph plotting (real sampled data from the shared expression engine)
// ---------------------------------------------------------------------------

function GraphPlot({
  command,
  animate,
  revealMs,
}: {
  command: Extract<WhiteboardCommand, { kind: "plot_graph" }>;
  animate: boolean;
  revealMs: number;
}) {
  const view = useMemo(() => {
    try {
      const points = sampleFunction(command.expression, command.x_min, command.x_max, 320);
      const [yMin, yMax] =
        command.y_min != null && command.y_max != null
          ? [command.y_min, command.y_max]
          : autoYRange(points);
      return { points, yMin, yMax, error: null as string | null };
    } catch (err) {
      return {
        points: [] as ReturnType<typeof sampleFunction>,
        yMin: -10,
        yMax: 10,
        error: err instanceof Error ? err.message : "cannot plot this expression",
      };
    }
  }, [command]);

  const W = 460;
  const H = 280;
  const pad = 34;
  const spanX = command.x_max - command.x_min || 1;
  const spanY = view.yMax - view.yMin || 1;
  const toPx = (x: number, y: number): [number, number] => [
    pad + ((x - command.x_min) / spanX) * (W - 2 * pad),
    H - pad - ((y - view.yMin) / spanY) * (H - 2 * pad),
  ];

  // break the polyline wherever y is undefined (asymptotes, domains)
  const paths: string[] = [];
  let current: string[] = [];
  for (const p of view.points) {
    if (p.y === null || !Number.isFinite(p.y)) {
      if (current.length > 1) paths.push(current.join(" "));
      current = [];
      continue;
    }
    const [px, py] = toPx(p.x, p.y);
    current.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }
  if (current.length > 1) paths.push(current.join(" "));

  const zeroY = toPx(0, 0)[1];
  const zeroX = toPx(0, 0)[0];
  const drawStyle = animate ? cssVars({ "--reveal-ms": `${revealMs}ms` }) : undefined;

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Graph of ${command.expression}`}
        style={{ width: "100%", maxWidth: W, background: "var(--board-bg)", border: "1px solid var(--line)", borderRadius: 10 }}
      >
        {/* grid */}
        {Array.from({ length: 9 }, (_, i) => {
          const gx = pad + ((W - 2 * pad) * i) / 8;
          const gy = pad + ((H - 2 * pad) * i) / 8;
          return (
            <g key={i} stroke="var(--line)" strokeWidth="0.5">
              <line x1={gx} y1={pad} x2={gx} y2={H - pad} />
              <line x1={pad} y1={gy} x2={W - pad} y2={gy} />
            </g>
          );
        })}
        {/* axes (only if inside view) */}
        {zeroY >= pad && zeroY <= H - pad && (
          <line x1={pad} y1={zeroY} x2={W - pad} y2={zeroY} stroke="var(--line-strong)" strokeWidth="1.2" />
        )}
        {zeroX >= pad && zeroX <= W - pad && (
          <line x1={zeroX} y1={pad} x2={zeroX} y2={H - pad} stroke="var(--line-strong)" strokeWidth="1.2" />
        )}
        {/* curve — draws in along its real path when animated */}
        {paths.map((d, i) => (
          <polyline
            key={i}
            points={d}
            className={animate ? "board-draw" : undefined}
            pathLength={animate ? 1 : undefined}
            style={drawStyle}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {/* labels */}
        <text x={pad} y={H - 8} fontSize="11" fill="var(--text-mute)" className="mono">
          {command.x_min}
        </text>
        <text x={W - pad - 24} y={H - 8} fontSize="11" fill="var(--text-mute)" className="mono">
          {command.x_max}
        </text>
        <text x={W / 2 - 60} y={18} fontSize="12" fill="var(--text-soft)" className="mono">
          y = {command.expression}
        </text>
      </svg>
      {view.error && (
        <figcaption className="mt-1 text-xs" style={{ color: "var(--bad)" }}>
          {view.error}
        </figcaption>
      )}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Diagrams (plain SVG shapes from the structured command)
// ---------------------------------------------------------------------------

function renderShape(s: DiagramShape) {
  const stroke = "var(--text)";
  const common = { stroke, strokeWidth: 1.8, fill: "none" } as const;
  switch (s.type) {
    case "line":
      return <line x1={s.x} y1={s.y} x2={s.x2 ?? s.x} y2={s.y2 ?? s.y} {...common} />;
    case "arrow": {
      const x2 = s.x2 ?? s.x;
      const y2 = s.y2 ?? s.y;
      const angle = Math.atan2(y2 - s.y, x2 - s.x);
      const head = 9;
      return (
        <>
          <line x1={s.x} y1={s.y} x2={x2} y2={y2} {...common} />
          <path
            d={`M ${x2} ${y2} L ${x2 - head * Math.cos(angle - 0.42)} ${y2 - head * Math.sin(angle - 0.42)} M ${x2} ${y2} L ${x2 - head * Math.cos(angle + 0.42)} ${y2 - head * Math.sin(angle + 0.42)}`}
            {...common}
          />
        </>
      );
    }
    case "rect":
      return <rect x={s.x} y={s.y} width={s.w ?? 60} height={s.h ?? 40} rx="4" {...common} />;
    case "circle":
      return <ellipse cx={s.x} cy={s.y} rx={(s.w ?? 40) / 2} ry={(s.h ?? 40) / 2} {...common} />;
    case "text":
      return (
        <text x={s.x} y={s.y} fontSize="13" fill="var(--text-soft)" className="mono">
          {s.label ?? ""}
        </text>
      );
    default:
      return null;
  }
}

function Diagram({
  command,
  animate,
  revealMs,
}: {
  command: Extract<WhiteboardCommand, { kind: "draw_diagram" }>;
  animate: boolean;
  revealMs: number;
}) {
  return (
    <figure className="m-0">
      <svg
        viewBox="0 0 460 260"
        role="img"
        aria-label={command.description || "Teacher diagram"}
        style={{ width: "100%", maxWidth: 460, background: "var(--board-bg)", border: "1px solid var(--line)", borderRadius: 10 }}
      >
        {command.shapes.map((s, i) => {
          const timing = animate
            ? shapeTiming(i, command.shapes.length, revealMs)
            : null;
          return (
            <g
              key={i}
              className={timing ? "board-shape-in" : undefined}
              style={
                timing
                  ? cssVars({
                      "--shape-delay": `${timing.delayMs}ms`,
                      "--shape-ms": `${timing.durationMs}ms`,
                    })
                  : undefined
              }
            >
              {renderShape(s)}
            </g>
          );
        })}
      </svg>
      {command.description && (
        <figcaption className="mt-1.5 text-xs" style={{ color: "var(--text-mute)" }}>
          {command.description}
        </figcaption>
      )}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Item list
// ---------------------------------------------------------------------------

function BoardCard({
  item,
  highlighted,
  highlightAt,
  reducedMotion,
}: {
  item: BoardItem;
  highlighted: boolean;
  highlightAt: number | null;
  reducedMotion: boolean;
}) {
  const { command } = item;
  const border = highlighted ? "var(--accent)" : "var(--line)";
  const note =
    command.kind === "write_equation" ? command.label :
    command.kind === "plot_graph" ? command.label :
    null;

  // Entrance motion plays once, while the command is fresh — remounting the
  // board (e.g. navigating back) or re-highlighting must not replay it.
  const revealMs = isContentCommand(command)
    ? revealDurationMs(command, reducedMotion)
    : 0;
  const animate = revealMs > 0 && Date.now() - item.at < revealMs + 600;

  return (
    <article
      id={`board-item-${command.id}`}
      className="panel relative p-4"
      style={{ borderColor: border, transition: "border-color 0.2s ease" }}
      aria-label={note ?? command.kind}
    >
      {highlighted && highlightAt != null && (
        <span key={highlightAt} aria-hidden className="board-highlight-ring" />
      )}
      {command.kind === "write_equation" && (
        <>
          <div
            className={animate ? "board-reveal" : undefined}
            style={animate ? cssVars({ "--reveal-ms": `${revealMs}ms` }) : undefined}
          >
            <KaTeX latex={command.latex} />
          </div>
          {note && (
            <p className="mt-1.5 text-xs" style={{ color: "var(--text-mute)" }}>
              {note}
            </p>
          )}
        </>
      )}
      {command.kind === "plot_graph" && (
        <GraphPlot command={command} animate={animate} revealMs={revealMs} />
      )}
      {command.kind === "draw_diagram" && (
        <Diagram command={command} animate={animate} revealMs={revealMs} />
      )}
      {command.kind === "highlight" && (
        <p className="text-sm" style={{ color: "var(--accent)" }}>
          <strong>Highlighted:</strong> {command.note ?? "see the item above"}
        </p>
      )}
      {command.kind === "erase" && null}
    </article>
  );
}

/**
 * The classroom board: a scrolling teacher layer (equations, graphs,
 * diagrams) with the student's own Excalidraw sketches layered underneath
 * as a private scratch area. The teacher's structured commands are the only
 * thing that can modify the teacher layer.
 */
export default function Whiteboard() {
  const items = useBoardStore((s) => s.items);
  const highlight = useBoardStore((s) => s.highlight);
  const rejected = useBoardStore((s) => s.rejected);
  const dismissRejected = useBoardStore((s) => s.dismissRejected);
  const [studentMode, setStudentMode] = useState(false);
  const [Excalidraw, setExcalidraw] = useState<React.ComponentType<any> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  // Recently erased items stay mounted briefly so erase/clear fades out
  // instead of snapping away.
  const [exiting, setExiting] = useState<BoardItem[]>([]);
  const previousItems = useRef<BoardItem[]>(items);
  const exitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const previous = previousItems.current;
    previousItems.current = items;
    const currentIds = new Set(items.map((i) => i.command.id));
    const removed = previous.filter((i) => !currentIds.has(i.command.id));
    if (removed.length === 0 || reducedMotion) return;
    setExiting((prev) => {
      const known = new Set(prev.map((p) => p.command.id));
      return [...prev, ...removed.filter((r) => !known.has(r.command.id))];
    });
    for (const item of removed) {
      const id = item.command.id;
      const existing = exitTimers.current.get(id);
      if (existing) clearTimeout(existing);
      exitTimers.current.set(
        id,
        setTimeout(() => {
          exitTimers.current.delete(id);
          setExiting((prev) => prev.filter((p) => p.command.id !== id));
        }, EXIT_DURATION_MS + 80),
      );
    }
  }, [items, reducedMotion]);

  useEffect(() => {
    const timers = exitTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const liveIds = new Set(items.map((i) => i.command.id));
  const visibleExiting = exiting.filter((e) => !liveIds.has(e.command.id));

  // Excalidraw is heavy — load it only when the student actually draws.
  useEffect(() => {
    if (!studentMode || Excalidraw) return;
    let cancelled = false;
    import("@excalidraw/excalidraw").then((mod) => {
      if (!cancelled) setExcalidraw(() => (mod as any).Excalidraw ?? (mod as any).default);
    });
    return () => {
      cancelled = true;
    };
  }, [studentMode, Excalidraw]);

  const highlightId = highlight?.targetId ?? null;
  const highlightAt = highlight?.at ?? 0;

  // follow the newest teacher item; when something is highlighted, bring it
  // into view instead
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (highlightId) {
      const target = document.getElementById(`board-item-${highlightId}`);
      if (target && el.contains(target)) {
        target.scrollIntoView({
          block: "nearest",
          behavior: reducedMotion ? "auto" : "smooth",
        });
      }
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion ? "auto" : "smooth" });
  }, [items.length, highlightId, highlightAt, reducedMotion]);

  return (
    <section className="panel flex h-full min-h-0 flex-col overflow-hidden" aria-label="Whiteboard">
      <header
        className="flex items-center justify-between gap-3 border-b px-4 py-2.5"
        style={{ borderColor: "var(--line)" }}
      >
        <h2 className="text-sm font-semibold tracking-wide" style={{ color: "var(--text-soft)" }}>
          WHITEBOARD
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn"
            style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}
            aria-pressed={studentMode}
            onClick={() => setStudentMode((v) => !v)}
          >
            {studentMode ? "Close scratch pad" : "Scratch pad"}
          </button>
        </div>
      </header>

      {rejected && (
        <div
          className="flex items-center justify-between gap-3 px-4 py-2 text-xs"
          style={{ background: "color-mix(in srgb, var(--bad) 15%, transparent)", color: "var(--bad)" }}
          role="alert"
        >
          <span>{rejected}</span>
          <button type="button" className="btn" style={{ padding: "0.15rem 0.55rem", fontSize: "0.72rem" }} onClick={dismissRejected}>
            Dismiss
          </button>
        </div>
      )}

      <div ref={scrollRef} className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {items.length === 0 && visibleExiting.length === 0 && !studentMode && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm" style={{ color: "var(--text-mute)" }}>
              The board is empty.
            </p>
            <p className="max-w-xs text-xs leading-relaxed" style={{ color: "var(--text-mute)" }}>
              Ask the teacher to write an equation, plot a graph or draw a diagram — she will put it here.
            </p>
          </div>
        )}
        {items.map((item) => (
          <BoardCard
            key={item.command.id}
            item={item}
            highlighted={Boolean(highlight && highlight.targetId === item.command.id)}
            highlightAt={highlight?.at ?? null}
            reducedMotion={reducedMotion}
          />
        ))}
        {visibleExiting.map((item) => (
          <div key={`exit-${item.command.id}`} className="board-exit" aria-hidden>
            <BoardCard item={item} highlighted={false} highlightAt={null} reducedMotion={reducedMotion} />
          </div>
        ))}
        {highlight && !highlight.targetId && (
          <p className="text-sm" style={{ color: "var(--accent)" }}>
            {highlight.note ?? "The teacher is drawing your attention to the board."}
          </p>
        )}
      </div>

      {studentMode && (
        <div className="border-t" style={{ borderColor: "var(--line)", height: "45%" }}>
          {Excalidraw ? (
            <Excalidraw
              theme="dark"
              UIOptions={{ canvasActions: { toggleTheme: false } }}
              initialData={{ elements: [], appState: { viewBackgroundColor: "var(--board-bg)" } }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: "var(--text-mute)" }}>
              Loading scratch pad…
            </div>
          )}
        </div>
      )}
    </section>
  );
}
