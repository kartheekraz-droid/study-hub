import { useMemo, useState } from "react";
import { useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { dueLabel, relativeDay, todayISO } from "../lib/dates";
import { countTasks, displayStatus, sortTasks } from "../lib/logic";
import type { DisplayStatus, Task, TaskKind, TaskStatus } from "../lib/types";
import { KIND_ICON, KIND_LABEL, TaskForm, statusPatch } from "../components/TaskForm";
import { EmptyState, PriorityDot, ProgressBar, STATUS_LABEL, StatusBadge } from "../components/ui";

type Filter = "all" | DisplayStatus;

export default function Tasks() {
  const { data, update, remove } = useData();
  const { attempt } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [kind, setKind] = useState<TaskKind | "all">("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "board">(() => (localStorage.getItem("studyhub:taskview") === "board" ? "board" : "list"));
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const today = todayISO();

  const counts = useMemo(() => countTasks(data.tasks, today), [data.tasks, today]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortTasks(
      data.tasks.filter(
        (t) =>
          (filter === "all" || displayStatus(t, today) === filter) &&
          (kind === "all" || t.kind === kind) &&
          (!q || `${t.title} ${t.subject} ${t.description}`.toLowerCase().includes(q)),
      ),
      today,
    );
  }, [data.tasks, filter, kind, query, today]);

  const setStatus = (t: Task, s: TaskStatus) => void attempt(() => update("tasks", t.id, statusPatch(t, s)));
  const del = (t: Task) => {
    if (confirm(`Delete “${t.title}”?`)) void attempt(() => remove("tasks", t.id), "Task deleted");
  };

  const switchView = (v: "list" | "board") => {
    setView(v);
    try {
      localStorage.setItem("studyhub:taskview", v);
    } catch {
      /* storage blocked */
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tasks & assignments</h1>
          <p className="muted">
            {counts.completed} of {counts.total} done
            {counts.delayed > 0 && <> · <span className="text-danger">{counts.delayed} delayed</span></>}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          + New task
        </button>
      </div>
      <ProgressBar value={counts.completionRate} label="Tasks completed" />

      <div className="tabs" role="tablist" aria-label="Filter by status">
        {(["all", "todo", "in_progress", "delayed", "completed"] as Filter[]).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={`tab ${filter === f ? "is-on" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : STATUS_LABEL[f]} <span className="tab-count">{f === "all" ? counts.total : counts[f]}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input className="search" type="search" placeholder="Search tasks…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search tasks" />
        <select value={kind} onChange={(e) => setKind(e.target.value as TaskKind | "all")} aria-label="Filter by type">
          <option value="all">All types</option>
          {(Object.keys(KIND_LABEL) as TaskKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <div className="segmented" role="radiogroup" aria-label="View">
          <button role="radio" aria-checked={view === "list"} className={view === "list" ? "is-on" : ""} onClick={() => switchView("list")}>
            List
          </button>
          <button role="radio" aria-checked={view === "board"} className={view === "board" ? "is-on" : ""} onClick={() => switchView("board")}>
            Board
          </button>
        </div>
      </div>

      {data.tasks.length === 0 ? (
        <EmptyState icon="📋" title="No tasks yet">
          <p className="muted">Add assignments, homework and exams to track what's to do, ongoing, delayed or done.</p>
          <button className="btn btn-primary" onClick={() => setEditing("new")}>
            Add your first task
          </button>
        </EmptyState>
      ) : view === "list" ? (
        visible.length === 0 ? (
          <EmptyState icon="🔍" title="No tasks match these filters" />
        ) : (
          <ul className="list">
            {visible.map((t) => (
              <TaskRow key={t.id} task={t} today={today} onEdit={() => setEditing(t)} onStatus={(s) => setStatus(t, s)} onDelete={() => del(t)} />
            ))}
          </ul>
        )
      ) : (
        <div className="board">
          {(["todo", "in_progress", "delayed", "completed"] as DisplayStatus[]).map((col) => {
            const items = visible.filter((t) => displayStatus(t, today) === col);
            return (
              <section key={col} className={`board-col board-${col}`} aria-label={STATUS_LABEL[col]}>
                <h2>
                  {STATUS_LABEL[col]} <span className="tab-count">{items.length}</span>
                </h2>
                {items.map((t) => (
                  <article key={t.id} className="board-card">
                    <button className="board-title" onClick={() => setEditing(t)}>
                      <PriorityDot priority={t.priority} /> {t.title}
                    </button>
                    <p className="muted small">
                      {KIND_ICON[t.kind]} {t.subject || KIND_LABEL[t.kind]}
                      {t.due_date && ` · ${relativeDay(t.due_date, today)}`}
                    </p>
                    <select value={t.status} aria-label={`Status of ${t.title}`} onChange={(e) => setStatus(t, e.target.value as TaskStatus)}>
                      <option value="todo">To do</option>
                      <option value="in_progress">Ongoing</option>
                      <option value="completed">Completed</option>
                    </select>
                  </article>
                ))}
              </section>
            );
          })}
        </div>
      )}

      {editing && <TaskForm task={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function TaskRow({
  task,
  today,
  onEdit,
  onStatus,
  onDelete,
}: {
  task: Task;
  today: string;
  onEdit: () => void;
  onStatus: (s: TaskStatus) => void;
  onDelete?: () => void;
}) {
  const done = task.status === "completed";
  const s = displayStatus(task, today);
  return (
    <li className={`list-item task-row ${done ? "is-done" : ""} ${s === "delayed" ? "is-delayed" : ""}`}>
      <input
        type="checkbox"
        className="task-check"
        checked={done}
        aria-label={done ? `Mark “${task.title}” not done` : `Mark “${task.title}” done`}
        onChange={() => onStatus(done ? "todo" : "completed")}
      />
      <button className="list-main as-button" onClick={onEdit}>
        <span className="task-title">
          <PriorityDot priority={task.priority} /> {task.title}
        </span>
        <span className="muted small">
          {KIND_ICON[task.kind]} {KIND_LABEL[task.kind]}
          {task.subject && ` · ${task.subject}`}
          {task.due_date && (
            <>
              {" · "}
              <span className={s === "delayed" ? "text-danger" : ""}>{dueLabel(task.due_date, today)}</span>
            </>
          )}
        </span>
      </button>
      <div className="row gap-xs task-actions">
        <StatusBadge task={task} today={today} />
        {!done && task.status === "todo" && (
          <button className="btn btn-xs" onClick={() => onStatus("in_progress")}>
            Start
          </button>
        )}
        {onDelete && (
          <button className="icon-btn" aria-label={`Delete ${task.title}`} onClick={onDelete}>
            🗑️
          </button>
        )}
      </div>
    </li>
  );
}
