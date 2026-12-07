import { useMemo, useState, type FormEvent } from "react";
import { useSettings, useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { useTimer } from "../context/TimerContext";
import { addDays, formatClock, formatDate, formatMinutes, isValidISODate, lastNDays, relativeDay, todayISO, weekdayShort } from "../lib/dates";
import { currentStreak, minutesByDay, minutesBySubject, minutesOn, minutesThisWeek, studyDays } from "../lib/logic";
import type { TimerMode } from "../lib/timer";
import { BarChart, EmptyState, HBarList, ProgressRing } from "../components/ui";

export default function Study() {
  const { data } = useData();
  const { settings } = useSettings();
  const today = todayISO();
  const [range, setRange] = useState<7 | 30>(7);

  const sessions = data.study_sessions;
  const todayMin = minutesOn(sessions, today);
  const weekMin = minutesThisWeek(sessions, today);
  const streak = currentStreak(studyDays(sessions), today);

  const days = useMemo(() => lastNDays(today, range), [today, range]);
  const perDay = useMemo(() => minutesByDay(sessions, days), [sessions, days]);
  const bySubject = useMemo(() => minutesBySubject(sessions, days[0] ?? today, today), [sessions, days, today]);
  const total = perDay.reduce((a, b) => a + b, 0);

  const recent = useMemo(() => [...sessions].sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? 1 : -1) : a.date < b.date ? 1 : -1)).slice(0, 15), [sessions]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Study hours</h1>
          <p className="muted">Use the timer or log time by hand. Daily goal: {formatMinutes(settings.dailyGoalMinutes)}.</p>
        </div>
      </div>

      <div className="grid-study">
        <TimerCard />
        <section className="card stats-card">
          <ProgressRing value={todayMin / settings.dailyGoalMinutes} label={formatMinutes(todayMin)} sub="today" size={112} />
          <dl className="stat-list">
            <div>
              <dt>This week</dt>
              <dd>{formatMinutes(weekMin)}</dd>
            </div>
            <div>
              <dt>Study streak</dt>
              <dd>
                {streak} day{streak === 1 ? "" : "s"} {streak >= 3 ? "🔥" : ""}
              </dd>
            </div>
            <div>
              <dt>Goal today</dt>
              <dd>{todayMin >= settings.dailyGoalMinutes ? "Reached ✓" : `${formatMinutes(settings.dailyGoalMinutes - todayMin)} to go`}</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="card">
        <div className="row between wrap gap-s">
          <h2>
            Minutes studied per day <span className="muted small">· {formatMinutes(total)} total</span>
          </h2>
          <div className="segmented" role="radiogroup" aria-label="Range">
            {([7, 30] as const).map((r) => (
              <button key={r} role="radio" aria-checked={range === r} className={range === r ? "is-on" : ""} onClick={() => setRange(r)}>
                {r} days
              </button>
            ))}
          </div>
        </div>
        <BarChart
          goal={settings.dailyGoalMinutes}
          format={formatMinutes}
          height={180}
          data={days.map((d, i) => ({
            key: d,
            label: range === 7 ? weekdayShort(d) : i % 5 === 4 || d === today ? formatDate(d, { day: "numeric" }) : "",
            value: perDay[i] ?? 0,
            tip: `${formatMinutes(perDay[i] ?? 0)} · ${formatDate(d, { weekday: "short", day: "numeric", month: "short" })}`,
            highlight: d === today,
          }))}
        />
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>By subject ({range} days)</h2>
          {bySubject.length ? (
            <HBarList rows={bySubject.map((s) => ({ label: s.subject, value: s.minutes }))} format={formatMinutes} />
          ) : (
            <p className="muted">No sessions in this period.</p>
          )}
        </section>
        <LogForm />
      </div>

      <section>
        <h2 className="section-title">Recent sessions</h2>
        {recent.length === 0 ? (
          <EmptyState icon="⏱️" title="No study sessions yet">
            <p className="muted">Start the timer above or log a session to see your progress.</p>
          </EmptyState>
        ) : (
          <SessionList sessions={recent} />
        )}
      </section>
    </div>
  );
}

function SessionList({ sessions }: { sessions: ReturnType<typeof useData>["data"]["study_sessions"] }) {
  const { remove } = useData();
  const { attempt } = useToast();
  return (
    <ul className="list">
      {sessions.map((s) => (
        <li key={s.id} className="list-item">
          <div className="list-main">
            <strong>
              {formatMinutes(s.minutes)} · {s.subject || "General"}
            </strong>
            <span className="muted small">
              {relativeDay(s.date)}
              {s.note && ` · ${s.note}`}
            </span>
          </div>
          <button
            className="icon-btn"
            aria-label="Delete session"
            onClick={() => confirm("Delete this study session?") && void attempt(() => remove("study_sessions", s.id), "Session deleted")}
          >
            🗑️
          </button>
        </li>
      ))}
    </ul>
  );
}

function subjectsFrom(data: ReturnType<typeof useData>["data"]): string[] {
  return [...new Set([...data.study_sessions.map((s) => s.subject), ...data.tasks.map((t) => t.subject)].map((s) => s.trim()).filter(Boolean))].sort();
}

function TimerCard() {
  const { state, elapsed, target, start, pause, finish, discard, setMode, setSubject } = useTimer();
  const { settings } = useSettings();
  const { data } = useData();
  const idle = !state.running && state.accumulatedMs === 0;
  const shown = target === null ? elapsed : Math.max(0, target - elapsed);
  const progress = target ? Math.min(1, elapsed / target) : 0;

  const modes: { id: TimerMode; label: string }[] = [
    { id: "focus", label: `Focus ${settings.pomodoroMinutes}m` },
    { id: "break", label: `Break ${settings.breakMinutes}m` },
    { id: "stopwatch", label: "Stopwatch" },
  ];

  return (
    <section className={`card timer-card mode-${state.mode}`}>
      <div className="segmented" role="radiogroup" aria-label="Timer mode">
        {modes.map((m) => (
          <button key={m.id} role="radio" aria-checked={state.mode === m.id} disabled={!idle && state.mode !== m.id} className={state.mode === m.id ? "is-on" : ""} onClick={() => setMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="timer-face" aria-live="off">
        <span className="timer-digits">{formatClock(shown / 1000)}</span>
        {target !== null && (
          <div className="timer-track" aria-hidden="true">
            <div style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>
      {state.mode !== "break" && (
        <label className="field">
          <span>Subject</span>
          <input value={state.subject} list="study-subjects" maxLength={120} onChange={(e) => setSubject(e.target.value)} placeholder="What are you studying?" />
          <datalist id="study-subjects">
            {subjectsFrom(data).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
      )}
      <div className="row gap-s center wrap">
        {state.running ? (
          <button className="btn btn-lg" onClick={pause}>
            ⏸ Pause
          </button>
        ) : (
          <button className="btn btn-primary btn-lg" onClick={start}>
            ▶ {idle ? "Start" : "Resume"}
          </button>
        )}
        {!idle && state.mode !== "break" && (
          <button className="btn btn-lg" onClick={() => void finish()}>
            ✓ Finish & log
          </button>
        )}
        {!idle && (
          <button className="btn btn-ghost btn-lg" onClick={() => (state.mode === "break" || confirm("Discard this session without logging it?")) && discard()}>
            Reset
          </button>
        )}
      </div>
      <p className="muted small center">The timer keeps running if you switch pages or close the tab.</p>
    </section>
  );
}

function LogForm() {
  const { data, insert } = useData();
  const { attempt } = useToast();
  const today = todayISO();
  const [subject, setSubject] = useState("");
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");

  const total = Math.round((Number(hours) || 0) * 60 + (Number(minutes) || 0));
  const valid = total >= 1 && total <= 1440 && isValidISODate(date) && date <= today && date >= addDays(today, -365);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const ok = await attempt(() => insert("study_sessions", { subject: subject.trim(), minutes: total, date, note: note.trim() }), `Logged ${formatMinutes(total)}`);
    if (ok) {
      setHours("");
      setMinutes("");
      setNote("");
    }
  }

  return (
    <section className="card">
      <h2>Log study time</h2>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Subject</span>
          <input value={subject} list="log-subjects" maxLength={120} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Maths" />
          <datalist id="log-subjects">
            {subjectsFrom(data).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <div className="grid-3">
          <label className="field">
            <span>Hours</span>
            <input type="number" inputMode="numeric" min={0} max={24} step={1} value={hours} onChange={(e) => setHours(e.target.value)} />
          </label>
          <label className="field">
            <span>Minutes</span>
            <input type="number" inputMode="numeric" min={0} max={59} step={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
          <label className="field">
            <span>Date</span>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Note</span>
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Chapter 4, practice problems…" />
        </label>
        {total > 1440 && <p className="text-danger small">A session can be at most 24 hours.</p>}
        <button className="btn btn-primary" type="submit" disabled={!valid}>
          Add {total > 0 && total <= 1440 ? formatMinutes(total) : "session"}
        </button>
      </form>
    </section>
  );
}
