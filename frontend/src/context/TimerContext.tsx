import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatClock, todayISO } from "../lib/dates";
import {
  elapsedMs,
  loadTimer,
  minutesToLog,
  pauseTimer,
  resetTimer,
  startTimer,
  targetMs,
  type TimerMode,
  type TimerState,
} from "../lib/timer";
import { useSettings, useToast } from "./AppContext";
import { useData } from "./DataContext";

const KEY = "studyhub:timer";

interface TimerApi {
  state: TimerState;
  elapsed: number;
  target: number | null;
  start: () => void;
  pause: () => void;
  /** Stop and log the time studied so far (focus / stopwatch). */
  finish: () => Promise<void>;
  discard: () => void;
  setMode: (mode: TimerMode) => void;
  setSubject: (subject: string) => void;
}

const Ctx = createContext<TimerApi | null>(null);

function chime() {
  try {
    navigator.vibrate?.([200, 100, 200]);
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    [0, 0.25, 0.5].forEach((t, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = [660, 880, 990][i] ?? 880;
      gain.gain.setValueAtTime(0.2, ctx.currentTime + t);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.24);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* audio blocked: ignore */
  }
}

export function TimerProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const { insert } = useData();
  const { notify } = useToast();
  const [state, setState] = useState<TimerState>(() => loadTimer(KEY));
  const [now, setNow] = useState(() => Date.now());
  const completing = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  useEffect(() => {
    if (!state.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [state.running]);

  const target = targetMs(state.mode, settings.pomodoroMinutes, settings.breakMinutes);
  const elapsed = elapsedMs(state, now);

  const logMinutes = useCallback(
    async (minutes: number, subject: string) => {
      if (minutes < 1) return false;
      try {
        await insert("study_sessions", { subject, minutes, date: todayISO(), note: "Timer" });
        return true;
      } catch (e) {
        notify(`Could not save the session: ${e instanceof Error ? e.message : e}`, "error");
        return false;
      }
    },
    [insert, notify],
  );

  // Pomodoro phase finished (also catches phases that ended while the app was closed).
  useEffect(() => {
    if (!state.running || target === null || elapsed < target || completing.current) return;
    completing.current = true;
    const finished = state;
    setState(resetTimer(finished, finished.mode === "focus" ? "break" : "focus"));
    chime();
    void (async () => {
      if (finished.mode === "focus") {
        const ok = await logMinutes(minutesToLog(target), finished.subject);
        notify(ok ? "Focus session done and logged. Time for a break!" : "Focus session done.", "success");
      } else {
        notify("Break over. Ready for the next focus session?", "info");
      }
      completing.current = false;
    })();
  }, [elapsed, target, state, logMinutes, notify]);

  // Show the countdown in the tab title while running.
  useEffect(() => {
    if (!state.running) {
      document.title = "Study Hub";
      return;
    }
    const shown = target === null ? elapsed : Math.max(0, target - elapsed);
    document.title = `${formatClock(shown / 1000)} · ${state.mode === "break" ? "Break" : "Focus"}`;
  }, [state.running, state.mode, elapsed, target]);
  useEffect(() => () => void (document.title = "Study Hub"), []);

  const api = useMemo<TimerApi>(
    () => ({
      state,
      elapsed,
      target,
      start: () => {
        const t = Date.now();
        setNow(t);
        setState((s) => startTimer(s, t));
      },
      pause: () => setState((s) => pauseTimer(s, Date.now())),
      finish: async () => {
        const current = pauseTimer(state, Date.now());
        setState(resetTimer(current));
        if (current.mode === "break") return;
        const minutes = minutesToLog(elapsedMs(current, Date.now()));
        if (minutes < 1) {
          notify("Less than a minute, so nothing was logged.", "info");
          return;
        }
        if (await logMinutes(minutes, current.subject)) notify(`Logged ${minutes} min of study.`, "success");
      },
      discard: () => setState((s) => resetTimer(s)),
      setMode: (mode) => setState((s) => (s.running || s.accumulatedMs > 0 ? s : resetTimer(s, mode))),
      setSubject: (subject) => setState((s) => ({ ...s, subject: subject.slice(0, 120) })),
    }),
    [state, elapsed, target, logMinutes, notify],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useTimer(): TimerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTimer must be used inside <TimerProvider>");
  return v;
}
