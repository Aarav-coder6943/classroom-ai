"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import katex from "katex";
import {
  autoYRange,
  sampleFunction,
  type WhiteboardCommand,
} from "@classroom/whiteboard";
import { useBoardStore, type BoardItem } from "@/stores/boardStore";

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

function GraphPlot({ command }: { command: Extract<WhiteboardCommand, { kind: "plot_graph" }> }) {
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
        {/* curve */}
        {paths.map((d, i) => (
          <polyline
            key={i}
            points={d}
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

function Diagram({ command }: { command: Extract<WhiteboardCommand, { kind: "draw_diagram" }> }) {
  return (
    <figure className="m-0">
      <svg
        viewBox="0 0 460 260"
        role="img"
        aria-label={command.description || "Teacher diagram"}
        style={{ width: "100%", maxWidth: 460, background: "var(--board-bg)", border: "1px solid var(--line)", borderRadius: 10 }}
      >
        {command.shapes.map((s, i) => {
          const stroke = "var(--text)";
          const common = { stroke, strokeWidth: 1.8, fill: "none" } as const;
          switch (s.type) {
            case "line":
              return <line key={i} x1={s.x} y1={s.y} x2={s.x2 ?? s.x} y2={s.y2 ?? s.y} {...common} />;
            case "arrow": {
              const x2 = s.x2 ?? s.x;
              const y2 = s.y2 ?? s.y;
              const angle = Math.atan2(y2 - s.y, x2 - s.x);
              const head = 9;
              return (
                <g key={i}>
                  <line x1={s.x} y1={s.y} x2={x2} y2={y2} {...common} />
                  <path
                    d={`M ${x2} ${y2} L ${x2 - head * Math.cos(angle - 0.42)} ${y2 - head * Math.sin(angle - 0.42)} M ${x2} ${y2} L ${x2 - head * Math.cos(angle + 0.42)} ${y2 - head * Math.sin(angle + 0.42)}`}
                    {...common}
                  />
                </g>
              );
            }
            case "rect":
              return (
                <rect key={i} x={s.x} y={s.y} width={s.w ?? 60} height={s.h ?? 40} rx="4" {...common} />
              );
            case "circle":
              return <ellipse key={i} cx={s.x} cy={s.y} rx={(s.w ?? 40) / 2} ry={(s.h ?? 40) / 2} {...common} />;
            case "text":
              return (
                <text key={i} x={s.x} y={s.y} fontSize="13" fill="var(--text-soft)" className="mono">
                  {s.label ?? ""}
                </text>
              );
            default:
              return null;
          }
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

function BoardCard({ item, highlighted }: { item: BoardItem; highlighted: boolean }) {
  const { command } = item;
  const border = highlighted ? "var(--accent)" : "var(--line)";
  const note =
    command.kind === "write_equation" ? command.label :
    command.kind === "plot_graph" ? command.label :
    null;

  return (
    <article
      className="panel p-4"
      style={{ borderColor: border, transition: "border-color 0.2s ease" }}
      aria-label={note ?? command.kind}
    >
      {command.kind === "write_equation" && (
        <>
          <KaTeX latex={command.latex} />
          {note && (
            <p className="mt-1.5 text-xs" style={{ color: "var(--text-mute)" }}>
              {note}
            </p>
          )}
        </>
      )}
      {command.kind === "plot_graph" && <GraphPlot command={command} />}
      {command.kind === "draw_diagram" && <Diagram command={command} />}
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

  // keep the newest teacher item in view
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [items.length]);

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
        {items.length === 0 && !studentMode && (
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
          />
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
