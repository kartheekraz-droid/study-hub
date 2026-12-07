import { describe, expect, it, vi } from "vitest";
import { parseBackup, sanitizeRow } from "./backup";
import { addDays, daysBetween, dueLabel, formatClock, formatMinutes, isValidISODate, lastNDays, relativeDay, startOfWeek, todayISO } from "./dates";
import { filenameFrom } from "./api";
import { bestStreak, completedLate, countTasks, currentStreak, displayStatus, habitRate, minutesBySubject, minutesThisWeek, sortTasks } from "./logic";
import { normalizeSettings } from "./settings";
import { LocalRepo, uuid } from "./store";
import { IDLE, elapsedMs, loadTimer, minutesToLog, pauseTimer, resetTimer, startTimer } from "./timer";
import type { Habit, StudySession, Task } from "./types";

const task = (p: Partial<Task>): Task => ({
  id: uuid(),
  title: "t",
  description: "",
  subject: "",
  kind: "todo",
  status: "todo",
  priority: "medium",
  due_date: null,
  completed_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
  ...p,
});

describe("dates", () => {
  it("uses the local calendar day, not UTC", () => {
    // 00:30 local time must stay on the same local day (toISOString would move it in IST)
    expect(todayISO(new Date(2026, 11, 4, 0, 30))).toBe("2026-12-04");
    expect(todayISO(new Date(2026, 11, 4, 23, 59))).toBe("2026-12-04");
  });
  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-03-28", "2026-04-02")).toBe(5);
  });
  it("lists the last N days oldest-first", () => {
    expect(lastNDays("2026-01-02", 3)).toEqual(["2025-12-31", "2026-01-01", "2026-01-02"]);
  });
  it("finds Monday", () => {
    expect(startOfWeek("2026-12-04")).toBe("2026-11-30"); // Friday -> Monday
    expect(startOfWeek("2026-12-06")).toBe("2026-11-30"); // Sunday -> previous Monday
    expect(startOfWeek("2026-11-30")).toBe("2026-11-30");
  });
  it("validates dates", () => {
    expect(isValidISODate("2026-02-29")).toBe(false);
    expect(isValidISODate("2028-02-29")).toBe(true);
    expect(isValidISODate("2026-13-01")).toBe(false);
    expect(isValidISODate("hello")).toBe(false);
    expect(isValidISODate(null)).toBe(false);
  });
  it("formats", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(59)).toBe("59m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(135)).toBe("2h 15m");
    expect(formatMinutes(-5)).toBe("0m");
    expect(formatClock(65)).toBe("01:05");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(relativeDay("2026-12-04", "2026-12-04")).toBe("Today");
    expect(relativeDay("2026-12-05", "2026-12-04")).toBe("Tomorrow");
    expect(relativeDay("2026-12-03", "2026-12-04")).toBe("Yesterday");
    expect(relativeDay("2026-12-07", "2026-12-04")).toBe("In 3 days");
    expect(relativeDay("2026-12-01", "2026-12-04")).toBe("3 days ago");
  });
});

describe("task status", () => {
  const today = "2026-12-04";
  it("marks open tasks past their due date as delayed", () => {
    expect(displayStatus(task({ due_date: "2026-12-03" }), today)).toBe("delayed");
    expect(displayStatus(task({ due_date: "2026-12-03", status: "in_progress" }), today)).toBe("delayed");
    expect(displayStatus(task({ due_date: today }), today)).toBe("todo");
    expect(displayStatus(task({ due_date: "2026-12-03", status: "completed" }), today)).toBe("completed");
    expect(displayStatus(task({ status: "in_progress" }), today)).toBe("in_progress");
  });
  it("detects late completion", () => {
    expect(completedLate(task({ status: "completed", due_date: "2026-12-01", completed_at: new Date(2026, 11, 2, 10).toISOString() }))).toBe(true);
    expect(completedLate(task({ status: "completed", due_date: "2026-12-02", completed_at: new Date(2026, 11, 2, 23).toISOString() }))).toBe(false);
    expect(completedLate(task({ status: "completed", due_date: "2026-12-02", completed_at: "garbage" }))).toBe(false);
  });
  it("counts and sorts", () => {
    const tasks = [
      task({ id: "a", status: "completed" }),
      task({ id: "b", due_date: "2026-12-01" }),
      task({ id: "c", due_date: today }),
      task({ id: "d", status: "in_progress", due_date: "2026-12-10" }),
      task({ id: "e" }),
      task({ id: "f", due_date: "2026-12-09", priority: "high" }),
    ];
    const c = countTasks(tasks, today);
    expect(c).toMatchObject({ total: 6, completed: 1, delayed: 1, in_progress: 1, todo: 3, dueToday: 1 });
    expect(c.completionRate).toBeCloseTo(1 / 6);
    expect(sortTasks(tasks, today).map((t) => t.id)).toEqual(["b", "d", "c", "f", "e", "a"]);
    expect(countTasks([], today).completionRate).toBe(0);
  });
});

describe("streaks and study stats", () => {
  const today = "2026-12-04";
  it("counts current streak including or excluding today", () => {
    expect(currentStreak(new Set(["2026-12-02", "2026-12-03", "2026-12-04"]), today)).toBe(3);
    expect(currentStreak(new Set(["2026-12-02", "2026-12-03"]), today)).toBe(2); // today not done yet
    expect(currentStreak(new Set(["2026-12-01", "2026-12-02"]), today)).toBe(0);
    expect(currentStreak(new Set(), today)).toBe(0);
  });
  it("finds the best streak across month boundaries", () => {
    expect(bestStreak(new Set(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-03"]))).toBe(3);
    expect(bestStreak(new Set())).toBe(0);
  });
  it("sums minutes", () => {
    const s = (date: string, minutes: number, subject = ""): StudySession => ({ id: uuid(), date, minutes, subject, note: "", created_at: "" });
    const sessions = [s("2026-11-29", 30, "Maths"), s("2026-11-30", 45, "Maths"), s("2026-12-04", 20, " "), s("2026-12-04", 15, "Physics")];
    expect(minutesThisWeek(sessions, today)).toBe(80);
    expect(minutesBySubject(sessions, "2026-11-30", today)).toEqual([
      { subject: "Maths", minutes: 45 },
      { subject: "General", minutes: 20 },
      { subject: "Physics", minutes: 15 },
    ]);
  });
  it("computes habit rate over days since creation", () => {
    const habit: Habit = { id: "h", name: "x", emoji: "x", color: "#000000", archived: false, created_at: new Date(2026, 11, 3, 9).toISOString() };
    const logs = [{ id: "1", habit_id: "h", date: "2026-12-04", created_at: "" }];
    expect(habitRate(habit, logs, today)).toBe(0.5);
  });
});

describe("timer", () => {
  it("tracks elapsed time across pause and resume", () => {
    let s = startTimer(IDLE, 1000);
    expect(elapsedMs(s, 61_000)).toBe(60_000);
    s = pauseTimer(s, 61_000);
    expect(elapsedMs(s, 999_999)).toBe(60_000);
    s = startTimer(s, 100_000);
    expect(elapsedMs(s, 130_000)).toBe(90_000);
    expect(startTimer(s, 5)).toBe(s); // already running
    expect(resetTimer({ ...s, subject: "Maths" }, "break")).toEqual({ ...IDLE, mode: "break", subject: "Maths" });
  });
  it("rounds minutes to log and clamps to 24h", () => {
    expect(minutesToLog(59_999)).toBe(0);
    expect(minutesToLog(60_000)).toBe(1);
    expect(minutesToLog(25 * 60_000 + 59_000)).toBe(25);
    expect(minutesToLog(48 * 3_600_000)).toBe(1440);
  });
  it("loads safely from corrupt storage", () => {
    localStorage.setItem("t", "{bad json");
    expect(loadTimer("t")).toEqual(IDLE);
    localStorage.setItem("t", JSON.stringify({ mode: "weird", running: true, startedAt: "x", accumulatedMs: -5 }));
    expect(loadTimer("t")).toEqual({ ...IDLE, running: false });
  });
});

describe("settings", () => {
  it("normalizes bad values", () => {
    expect(normalizeSettings({ dailyGoalMinutes: 99999, pomodoroMinutes: -3, docTheme: "neon", appearance: "x", name: 5 })).toMatchObject({
      dailyGoalMinutes: 960,
      pomodoroMinutes: 1,
      docTheme: "indigo",
      appearance: "system",
      name: "",
    });
    expect(normalizeSettings(null).dailyGoalMinutes).toBe(120);
  });
});

describe("store", () => {
  it("generates v4 uuids even without crypto.randomUUID (plain-http LAN)", () => {
    const spy = vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
      throw new Error("insecure context");
    });
    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(Array.from({ length: 200 }, uuid)).size).toBe(200);
    spy.mockRestore();
  });
  it("does CRUD in localStorage and cascades habit deletes", async () => {
    const repo = new LocalRepo();
    const h = await repo.insert("habits", { name: "Read", emoji: "📖", color: "#4f46e5", archived: false });
    await repo.insert("habit_logs", { habit_id: h.id, date: "2026-12-04" });
    await expect(repo.insert("habit_logs", { habit_id: h.id, date: "2026-12-04" })).rejects.toThrow(/already/);
    const u = await repo.update("habits", h.id, { name: "Read more" });
    expect(u).toMatchObject({ id: h.id, name: "Read more", created_at: h.created_at });
    await expect(repo.update("habits", "missing", { name: "x" })).rejects.toThrow(/not found/);
    await repo.remove("habits", h.id);
    expect(await repo.list("habits")).toEqual([]);
    expect(await repo.list("habit_logs")).toEqual([]);
  });
  it("survives corrupted storage", async () => {
    localStorage.setItem("studyhub:data:tasks", "not json");
    expect(await new LocalRepo().list("tasks")).toEqual([]);
    localStorage.setItem("studyhub:data:tasks", '{"a":1}');
    expect(await new LocalRepo().list("tasks")).toEqual([]);
  });
});

describe("backup", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("rejects non-backups", () => {
    expect(() => parseBackup("nope")).toThrow(/valid JSON/);
    expect(() => parseBackup("{}")).toThrow(/not a Study Hub backup/);
  });
  it("sanitizes rows and drops invalid ones", () => {
    const { backup, skipped } = parseBackup(
      JSON.stringify({
        app: "study-hub",
        data: {
          tasks: [{ id, title: "  ok ", status: "weird", due_date: "2026-02-30" }, { id: "bad", title: "x" }, { id, title: "" }],
          study_sessions: [{ id, minutes: 5000, date: "2026-01-01" }],
          habits: [],
          habit_logs: [{ id, habit_id: id, date: "2026-01-01" }],
          notes: [{ id, title: "<script>", content: 5 }],
          documents: [{ id, outline: { sections: [] }, format: "exe" }],
        },
      }),
    );
    expect(backup.data.tasks).toHaveLength(1);
    expect(backup.data.tasks[0]).toMatchObject({ title: "ok", status: "todo", due_date: null, kind: "todo" });
    expect(backup.data.study_sessions).toHaveLength(0);
    expect(backup.data.habit_logs).toHaveLength(0); // habit not in backup
    expect(backup.data.notes[0]).toMatchObject({ title: "<script>", content: "" });
    expect(backup.data.documents[0]!.format).toBe("pptx");
    expect(skipped).toBe(4);
  });
  it("keeps habit logs whose habit is present", () => {
    const h = sanitizeRow("habits", { id, name: "Run", color: "red" });
    expect(h).toMatchObject({ color: "#4f46e5", emoji: "✅", archived: false });
  });
});

describe("api helpers", () => {
  it("parses Content-Disposition", () => {
    expect(filenameFrom(`attachment; filename="a.pdf"; filename*=UTF-8''Caf%C3%A9.pdf`, "x")).toBe("Café.pdf");
    expect(filenameFrom('attachment; filename="a.pdf"', "x")).toBe("a.pdf");
    expect(filenameFrom(`attachment; filename*=UTF-8''%E0%A4%A`, "fallback.pdf")).toBe("fallback.pdf");
    expect(filenameFrom(null, "fallback.pdf")).toBe("fallback.pdf");
  });
});

describe("dueLabel", () => {
  it("reads naturally", () => {
    expect(dueLabel("2026-12-06", "2026-12-04")).toBe("Due in 2 days");
    expect(dueLabel("2026-12-04", "2026-12-04")).toBe("Due today");
    expect(dueLabel("2026-12-01", "2026-12-04")).toBe("Due 3 days ago");
  });
});
