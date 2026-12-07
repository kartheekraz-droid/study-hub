import type { DocTheme } from "./types";

export interface Settings {
  name: string;
  course: string;
  institution: string;
  dailyGoalMinutes: number;
  docTheme: DocTheme;
  appearance: "system" | "light" | "dark";
  pomodoroMinutes: number;
  breakMinutes: number;
}

export const DEFAULT_SETTINGS: Settings = {
  name: "",
  course: "",
  institution: "",
  dailyGoalMinutes: 120,
  docTheme: "indigo",
  appearance: "system",
  pomodoroMinutes: 25,
  breakMinutes: 5,
};

const KEY = "studyhub:settings";
const THEMES: DocTheme[] = ["indigo", "emerald", "rose", "slate", "amber"];

const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const str = (v: unknown, fallback: string, max = 160) => (typeof v === "string" ? v.slice(0, max) : fallback);

export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    name: str(r.name, d.name, 120),
    course: str(r.course, d.course, 120),
    institution: str(r.institution, d.institution),
    dailyGoalMinutes: clampInt(r.dailyGoalMinutes, 10, 960, d.dailyGoalMinutes),
    docTheme: THEMES.includes(r.docTheme as DocTheme) ? (r.docTheme as DocTheme) : d.docTheme,
    appearance: r.appearance === "light" || r.appearance === "dark" ? r.appearance : "system",
    pomodoroMinutes: clampInt(r.pomodoroMinutes, 1, 180, d.pomodoroMinutes),
    breakMinutes: clampInt(r.breakMinutes, 1, 60, d.breakMinutes),
  };
}

export function loadSettings(): Settings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: settings stay in memory for this session */
  }
}
