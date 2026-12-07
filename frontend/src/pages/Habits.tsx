import { useMemo, useRef, useState, type FormEvent } from "react";
import { useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { formatDate, lastNDays, todayISO, weekdayShort } from "../lib/dates";
import { bestStreak, currentStreak, habitDays, habitRate } from "../lib/logic";
import type { Habit } from "../lib/types";
import { EmptyState, Modal } from "../components/ui";

const SUGGESTIONS: [string, string][] = [
  ["📖", "Read 20 pages"],
  ["💧", "Drink 8 glasses of water"],
  ["🏃", "Exercise 30 min"],
  ["🧘", "Meditate 10 min"],
  ["😴", "Sleep before 11 pm"],
  ["📵", "1 hour phone-free study"],
  ["🔁", "Revise today's classes"],
  ["🧠", "Solve 3 practice problems"],
];
const COLORS = ["#4f46e5", "#059669", "#e11d48", "#d97706", "#0891b2", "#7c3aed"];

/** Toggle a habit for a day; guards against double taps creating duplicate logs. */
export function useHabitToggle() {
  const { data, insert, remove } = useData();
  const { attempt } = useToast();
  const pending = useRef(new Set<string>());
  return async (habitId: string, date: string) => {
    const key = `${habitId}:${date}`;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    try {
      const existing = data.habit_logs.find((l) => l.habit_id === habitId && l.date === date);
      await attempt<unknown>(() => (existing ? remove("habit_logs", existing.id) : insert("habit_logs", { habit_id: habitId, date })));
    } finally {
      pending.current.delete(key);
    }
  };
}

export default function Habits() {
  const { data, update, remove } = useData();
  const { attempt } = useToast();
  const toggle = useHabitToggle();
  const [editing, setEditing] = useState<Habit | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const today = todayISO();
  const week = useMemo(() => lastNDays(today, 7), [today]);

  const active = data.habits.filter((h) => !h.archived).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const archived = data.habits.filter((h) => h.archived);
  const doneToday = active.filter((h) => data.habit_logs.some((l) => l.habit_id === h.id && l.date === today)).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Daily habits</h1>
          <p className="muted">
            {active.length ? `${doneToday} of ${active.length} done today` : "Build streaks one day at a time."}
            {active.length > 0 && doneToday === active.length && " 🎉"}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          + New habit
        </button>
      </div>

      {active.length === 0 ? (
        <EmptyState icon="🔥" title="No habits yet">
          <p className="muted">Pick one to start:</p>
          <div className="preset-row center">
            {SUGGESTIONS.slice(0, 6).map(([emoji, name]) => (
              <SuggestionChip key={name} emoji={emoji} name={name} />
            ))}
          </div>
        </EmptyState>
      ) : (
        <ul className="habit-list">
          {active.map((h) => {
            const days = habitDays(data.habit_logs, h.id);
            const streak = currentStreak(days, today);
            const best = bestStreak(days);
            const rate = habitRate(h, data.habit_logs, today);
            return (
              <li key={h.id} className="card habit" style={{ ["--habit" as string]: h.color }}>
                <div className="habit-head">
                  <button className="habit-name as-button" onClick={() => setEditing(h)} aria-label={`Edit ${h.name}`}>
                    <span className="habit-emoji" aria-hidden="true">
                      {h.emoji}
                    </span>
                    <strong>{h.name}</strong>
                  </button>
                  <span className="habit-stats muted small">
                    🔥 {streak} · best {best} · {Math.round(rate * 100)}% (30d)
                  </span>
                </div>
                <div className="habit-week">
                  {week.map((d) => {
                    const on = days.has(d);
                    return (
                      <button
                        key={d}
                        className={`habit-day ${on ? "is-on" : ""} ${d === today ? "is-today" : ""}`}
                        aria-pressed={on}
                        aria-label={`${h.name} on ${formatDate(d, { weekday: "long", day: "numeric", month: "short" })}`}
                        onClick={() => void toggle(h.id, d)}
                      >
                        <span className="habit-dow">{weekdayShort(d)}</span>
                        <span className="habit-mark" aria-hidden="true">
                          {on ? "✓" : formatDate(d, { day: "numeric" })}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {archived.length > 0 && (
        <section>
          <button className="link-btn" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
            {showArchived ? "▾" : "▸"} Archived habits ({archived.length})
          </button>
          {showArchived && (
            <ul className="list">
              {archived.map((h) => (
                <li key={h.id} className="list-item">
                  <span className="list-main">
                    {h.emoji} {h.name}
                  </span>
                  <button className="btn btn-xs" onClick={() => void attempt(() => update("habits", h.id, { archived: false }), "Habit restored")}>
                    Restore
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Delete ${h.name}`}
                    onClick={() => confirm(`Delete “${h.name}” and its history?`) && void attempt(() => remove("habits", h.id), "Habit deleted")}
                  >
                    🗑️
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {editing && <HabitForm habit={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SuggestionChip({ emoji, name }: { emoji: string; name: string }) {
  const { insert } = useData();
  const { attempt } = useToast();
  return (
    <button className="chip" onClick={() => void attempt(() => insert("habits", { name, emoji, color: COLORS[0]!, archived: false }), "Habit added")}>
      {emoji} {name}
    </button>
  );
}

function HabitForm({ habit, onClose }: { habit?: Habit; onClose: () => void }) {
  const { insert, update, remove } = useData();
  const { attempt } = useToast();
  const [name, setName] = useState(habit?.name ?? "");
  const [emoji, setEmoji] = useState(habit?.emoji ?? "✅");
  const [color, setColor] = useState(habit?.color ?? COLORS[0]!);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n || saving) return;
    setSaving(true);
    const row = { name: n, emoji: [...emoji.trim()].slice(0, 2).join("") || "✅", color };
    const ok = await attempt(() => (habit ? update("habits", habit.id, row) : insert("habits", { ...row, archived: false })), habit ? "Habit updated" : "Habit added");
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Modal title={habit ? "Edit habit" : "New habit"} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <div className="grid-emoji">
          <label className="field">
            <span>Icon</span>
            <input value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="Emoji" className="emoji-input" />
          </label>
          <label className="field">
            <span>Habit *</span>
            <input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} placeholder="e.g. Revise for 30 minutes" />
          </label>
        </div>
        {!habit && (
          <div className="preset-row">
            {SUGGESTIONS.map(([em, n]) => (
              <button
                type="button"
                key={n}
                className="chip chip-sm"
                onClick={() => {
                  setEmoji(em);
                  setName(n);
                }}
              >
                {em} {n}
              </button>
            ))}
          </div>
        )}
        <div className="field">
          <span>Colour</span>
          <div className="swatches" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => (
              <button type="button" key={c} role="radio" aria-checked={color === c} aria-label={c} className={`swatch ${color === c ? "is-on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="modal-actions">
          {habit && (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => void attempt(() => update("habits", habit.id, { archived: true }), "Habit archived").then((r) => r && onClose())}>
                Archive
              </button>
              <button
                type="button"
                className="btn btn-ghost text-danger"
                onClick={() => confirm(`Delete “${habit.name}” and its history?`) && void attempt(() => remove("habits", habit.id), "Habit deleted").then(onClose)}
              >
                Delete
              </button>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
