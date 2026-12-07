import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useSettings, useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { addDays, formatDate, formatMinutes, lastNDays, todayISO, weekdayShort } from "../lib/dates";
import { countTasks, currentStreak, displayStatus, greeting, minutesByDay, minutesOn, sortTasks, studyDays } from "../lib/logic";
import type { Task } from "../lib/types";
import { TaskForm, statusPatch } from "../components/TaskForm";
import { BarChart, ProgressRing } from "../components/ui";
import { TaskRow } from "./Tasks";
import { useHabitToggle } from "./Habits";

export default function Dashboard() {
  const { data, update } = useData();
  const { settings } = useSettings();
  const { attempt } = useToast();
  const toggleHabit = useHabitToggle();
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const today = todayISO();

  const counts = countTasks(data.tasks, today);
  const studied = minutesOn(data.study_sessions, today);
  const streak = currentStreak(studyDays(data.study_sessions), today);
  const habits = data.habits.filter((h) => !h.archived);
  const doneToday = new Set(data.habit_logs.filter((l) => l.date === today).map((l) => l.habit_id));
  const habitsDone = habits.filter((h) => doneToday.has(h.id)).length;

  const focus = useMemo(
    () =>
      sortTasks(
        data.tasks.filter((t) => {
          const s = displayStatus(t, today);
          return s === "delayed" || s === "in_progress" || (s === "todo" && t.due_date === today);
        }),
        today,
      ).slice(0, 8),
    [data.tasks, today],
  );
  const upcoming = useMemo(() => {
    const end = addDays(today, 7);
    const shown = new Set(focus.map((t) => t.id));
    return sortTasks(
      data.tasks.filter((t) => !shown.has(t.id) && t.status !== "completed" && t.due_date && t.due_date > today && t.due_date <= end),
      today,
    ).slice(0, 6);
  }, [data.tasks, today, focus]);

  const week = lastNDays(today, 7);
  const perDay = minutesByDay(data.study_sessions, week);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>
            {greeting()}
            {settings.name ? `, ${settings.name.split(" ")[0]}` : ""} 👋
          </h1>
          <p className="muted">{formatDate(today, { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          + Quick task
        </button>
      </div>

      <div className="kpis">
        <Link to="/study" className="card kpi kpi-ring">
          <ProgressRing value={studied / settings.dailyGoalMinutes} label={formatMinutes(studied)} sub={`of ${formatMinutes(settings.dailyGoalMinutes)}`} size={84} />
          <span className="kpi-label">Studied today</span>
        </Link>
        <Link to="/tasks" className="card kpi">
          <span className="kpi-value">{counts.dueToday}</span>
          <span className="kpi-label">Due today</span>
          {counts.delayed > 0 && <span className="kpi-sub text-danger">{counts.delayed} delayed</span>}
        </Link>
        <Link to="/habits" className="card kpi">
          <span className="kpi-value">
            {habitsDone}/{habits.length}
          </span>
          <span className="kpi-label">Habits done</span>
        </Link>
        <Link to="/study" className="card kpi">
          <span className="kpi-value">
            {streak}
            {streak >= 3 ? "🔥" : ""}
          </span>
          <span className="kpi-label">Day study streak</span>
        </Link>
      </div>

      <div className="grid-dash">
        <section className="card">
          <h2>Today's focus</h2>
          {focus.length === 0 ? (
            <p className="muted">Nothing urgent. {counts.total === 0 ? <Link to="/tasks">Add your assignments</Link> : "Nice work!"}</p>
          ) : (
            <ul className="list compact">
              {focus.map((t) => (
                <TaskRow key={t.id} task={t} today={today} onEdit={() => setEditing(t)} onStatus={(s) => void attempt(() => update("tasks", t.id, statusPatch(t, s)))} />
              ))}
            </ul>
          )}
          {upcoming.length > 0 && (
            <>
              <h3 className="sub-title">Coming up this week</h3>
              <ul className="list compact">
                {upcoming.map((t) => (
                  <TaskRow key={t.id} task={t} today={today} onEdit={() => setEditing(t)} onStatus={(s) => void attempt(() => update("tasks", t.id, statusPatch(t, s)))} />
                ))}
              </ul>
            </>
          )}
        </section>

        <div className="stack">
          <section className="card">
            <h2>Habits today</h2>
            {habits.length === 0 ? (
              <p className="muted">
                <Link to="/habits">Add a habit</Link> to start a streak.
              </p>
            ) : (
              <ul className="habit-today">
                {habits.map((h) => (
                  <li key={h.id}>
                    <button className={`habit-pill ${doneToday.has(h.id) ? "is-on" : ""}`} style={{ ["--habit" as string]: h.color }} aria-pressed={doneToday.has(h.id)} onClick={() => void toggleHabit(h.id, today)}>
                      <span aria-hidden="true">{doneToday.has(h.id) ? "✓" : h.emoji}</span> {h.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <h2>Minutes studied, last 7 days</h2>
            <BarChart
              goal={settings.dailyGoalMinutes}
              format={formatMinutes}
              height={120}
              data={week.map((d, i) => ({
                key: d,
                label: weekdayShort(d),
                value: perDay[i] ?? 0,
                tip: `${formatMinutes(perDay[i] ?? 0)} · ${formatDate(d, { weekday: "short", day: "numeric", month: "short" })}`,
                highlight: d === today,
              }))}
            />
          </section>
          <Link to="/" className="card cta">
            <span aria-hidden="true">✨</span>
            <div>
              <strong>Need a PPT or report?</strong>
              <span className="muted small">Topic + notes, then one click.</span>
            </div>
          </Link>
        </div>
      </div>

      {editing && <TaskForm task={editing === "new" ? undefined : editing} defaults={{ due_date: today }} onClose={() => setEditing(null)} />}
    </div>
  );
}
