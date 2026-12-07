export type TimerMode = "focus" | "break" | "stopwatch";

export interface TimerState {
  mode: TimerMode;
  running: boolean;
  /** epoch ms when the current run started (null while paused) */
  startedAt: number | null;
  /** time banked from earlier runs before the last pause */
  accumulatedMs: number;
  subject: string;
}

export const IDLE: TimerState = { mode: "focus", running: false, startedAt: null, accumulatedMs: 0, subject: "" };

export function elapsedMs(s: TimerState, now: number): number {
  const live = s.running && s.startedAt !== null ? Math.max(0, now - s.startedAt) : 0;
  return s.accumulatedMs + live;
}

export function startTimer(s: TimerState, now: number): TimerState {
  return s.running ? s : { ...s, running: true, startedAt: now };
}

export function pauseTimer(s: TimerState, now: number): TimerState {
  return s.running ? { ...s, running: false, startedAt: null, accumulatedMs: elapsedMs(s, now) } : s;
}

export function resetTimer(s: TimerState, mode: TimerMode = s.mode): TimerState {
  return { ...IDLE, mode, subject: s.subject };
}

export function targetMs(mode: TimerMode, focusMinutes: number, breakMinutes: number): number | null {
  if (mode === "focus") return focusMinutes * 60_000;
  if (mode === "break") return breakMinutes * 60_000;
  return null;
}

/** Whole minutes to log for a run, clamped to the database's 1..1440 range (0 = nothing to log). */
export function minutesToLog(ms: number): number {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? 0 : Math.min(1440, m);
}

export function loadTimer(key: string): TimerState {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<TimerState> | null;
    if (!raw || typeof raw !== "object") return IDLE;
    const mode: TimerMode = raw.mode === "break" || raw.mode === "stopwatch" ? raw.mode : "focus";
    const startedAt = typeof raw.startedAt === "number" && Number.isFinite(raw.startedAt) ? raw.startedAt : null;
    const acc = typeof raw.accumulatedMs === "number" && raw.accumulatedMs >= 0 ? raw.accumulatedMs : 0;
    return {
      mode,
      running: raw.running === true && startedAt !== null,
      startedAt: raw.running === true ? startedAt : null,
      accumulatedMs: acc,
      subject: typeof raw.subject === "string" ? raw.subject.slice(0, 120) : "",
    };
  } catch {
    return IDLE;
  }
}
