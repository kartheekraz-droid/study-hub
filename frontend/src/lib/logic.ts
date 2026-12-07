import { addDays, daysBetween, lastNDays, startOfWeek, toISODate } from "./dates";
import type { DisplayStatus, Habit, HabitLog, Priority, StudySession, Task } from "./types";

export function displayStatus(task: Task, today: string): DisplayStatus {
  if (task.status === "completed") return "completed";
  if (task.due_date && task.due_date < today) return "delayed";
  return task.status;
}

/** Completed after the due date. */
export function completedLate(task: Task): boolean {
  if (task.status !== "completed" || !task.due_date || !task.completed_at) return false;
  const done = new Date(task.completed_at);
  if (Number.isNaN(done.getTime())) return false;
  const pad = (n: number) => String(n).padStart(2, "0");
  const doneDay = `${done.getFullYear()}-${pad(done.getMonth() + 1)}-${pad(done.getDate())}`;
  return doneDay > task.due_date;
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<DisplayStatus, number> = { delayed: 0, in_progress: 1, todo: 2, completed: 3 };

/** Overdue first, then by due date (undated last), then priority, then newest. */
export function sortTasks(tasks: Task[], today: string): Task[] {
  return [...tasks].sort((a, b) => {
    const s = STATUS_RANK[displayStatus(a, today)] - STATUS_RANK[displayStatus(b, today)];
    if (s) return s;
    if (a.due_date !== b.due_date) {
      if (!a.due_date) return 1;
      if (!b.due_date) return -1;
      return a.due_date < b.due_date ? -1 : 1;
    }
    const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (p) return p;
    return a.created_at < b.created_at ? 1 : -1;
  });
}

export interface TaskCounts {
  total: number;
  todo: number;
  in_progress: number;
  completed: number;
  delayed: number;
  dueToday: number;
  completionRate: number; // 0..1
}

export function countTasks(tasks: Task[], today: string): TaskCounts {
  const c: TaskCounts = { total: tasks.length, todo: 0, in_progress: 0, completed: 0, delayed: 0, dueToday: 0, completionRate: 0 };
  for (const t of tasks) {
    c[displayStatus(t, today)] += 1;
    if (t.status !== "completed" && t.due_date === today) c.dueToday += 1;
  }
  c.completionRate = c.total ? c.completed / c.total : 0;
  return c;
}

export function minutesByDay(sessions: StudySession[], days: string[]): number[] {
  const map = new Map<string, number>();
  for (const s of sessions) map.set(s.date, (map.get(s.date) ?? 0) + s.minutes);
  return days.map((d) => map.get(d) ?? 0);
}

export function minutesOn(sessions: StudySession[], day: string): number {
  return sessions.reduce((sum, s) => (s.date === day ? sum + s.minutes : sum), 0);
}

export function minutesThisWeek(sessions: StudySession[], today: string): number {
  const start = startOfWeek(today);
  return sessions.reduce((sum, s) => (s.date >= start && s.date <= today ? sum + s.minutes : sum), 0);
}

/** Subjects sorted by minutes, over the dates [from, to]. */
export function minutesBySubject(sessions: StudySession[], from: string, to: string): { subject: string; minutes: number }[] {
  const map = new Map<string, number>();
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue;
    const key = s.subject.trim() || "General";
    map.set(key, (map.get(key) ?? 0) + s.minutes);
  }
  return [...map].map(([subject, minutes]) => ({ subject, minutes })).sort((a, b) => b.minutes - a.minutes);
}

/**
 * Consecutive days ending today (or yesterday, if today isn't done yet) that are in `days`.
 * Returns 0 if neither today nor yesterday is present.
 */
export function currentStreak(days: Set<string>, today: string): number {
  let cursor = days.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function bestStreak(days: Set<string>): number {
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

export function habitDays(logs: HabitLog[], habitId: string): Set<string> {
  return new Set(logs.filter((l) => l.habit_id === habitId).map((l) => l.date));
}

/** Share of the last `window` days (bounded by the habit's creation) that were checked. */
export function habitRate(habit: Habit, logs: HabitLog[], today: string, window = 30): number {
  const createdAt = new Date(habit.created_at);
  const created = Number.isNaN(createdAt.getTime()) ? "" : toISODate(createdAt);
  // A habit created "in the future" (clock skew) is measured over the whole window.
  const days = lastNDays(today, window).filter((d) => created > today || d >= created);
  if (!days.length) return 0;
  const done = habitDays(logs, habit.id);
  return days.filter((d) => done.has(d)).length / days.length;
}

export function studyDays(sessions: StudySession[]): Set<string> {
  return new Set(sessions.map((s) => s.date));
}

export function greeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 5) return "Burning the midnight oil";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}
