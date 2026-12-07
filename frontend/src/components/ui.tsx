import { useEffect, useId, useRef, type ReactNode } from "react";
import { completedLate, displayStatus } from "../lib/logic";
import type { DisplayStatus, Priority, Task } from "../lib/types";

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  todo: "To do",
  in_progress: "Ongoing",
  completed: "Completed",
  delayed: "Delayed",
};

const STATUS_ICON: Record<DisplayStatus, string> = { todo: "○", in_progress: "◐", completed: "✓", delayed: "!" };

export function StatusBadge({ task, today }: { task: Task; today: string }) {
  const s = displayStatus(task, today);
  return (
    <span className={`badge badge-${s}`}>
      <span aria-hidden="true">{STATUS_ICON[s]}</span> {STATUS_LABEL[s]}
      {completedLate(task) ? " (late)" : ""}
    </span>
  );
}

export function PriorityDot({ priority }: { priority: Priority }) {
  return <span className={`prio prio-${priority}`} title={`${priority} priority`} aria-label={`${priority} priority`} />;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("input, textarea, select, button:not(.modal-close)");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}

export function ProgressRing({ value, size = 96, label, sub }: { value: number; size?: number; label: string; sub?: string }) {
  const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={`${label}${sub ? ` ${sub}` : ""}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="ring-fill"
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="ring-label">
        <strong>{label}</strong>
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="pbar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="pbar-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** text shown in the tooltip, e.g. "1h 20m on Mon 3 Dec" */
  tip: string;
  highlight?: boolean;
}

/** Single-series vertical bar chart with an optional goal line and hover/focus tooltips. */
export function BarChart({ data, goal, height = 160, format }: { data: BarDatum[]; goal?: number; height?: number; format: (v: number) => string }) {
  const max = Math.max(1, goal ?? 0, ...data.map((d) => d.value));
  return (
    <div className="chart">
      <div className="chart-plot" style={{ height }}>
        {goal !== undefined && goal > 0 && (
          <div className="chart-goal" style={{ bottom: `${(goal / max) * 100}%` }}>
            <span>Goal {format(goal)}</span>
          </div>
        )}
        {data.map((d) => (
          <div className="chart-slot" key={d.key}>
            <button
              type="button"
              className={`chart-bar ${d.highlight ? "is-today" : ""} ${d.value === 0 ? "is-zero" : ""}`}
              style={{ height: d.value === 0 ? undefined : `${(d.value / max) * 100}%` }}
              aria-label={d.tip}
            >
              <span className="chart-tip" role="tooltip">
                {d.tip}
              </span>
            </button>
          </div>
        ))}
      </div>
      <div className="chart-xs" aria-hidden="true">
        {data.map((d) => (
          <span key={d.key} className={d.highlight ? "is-today" : ""}>
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal bars with direct labels: used for minutes per subject. */
export function HBarList({ rows, format }: { rows: { label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="hbar-head">
            <span className="hbar-label">{r.label}</span>
            <span className="hbar-value">{format(r.value)}</span>
          </div>
          <div className="hbar-track">
            <div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
