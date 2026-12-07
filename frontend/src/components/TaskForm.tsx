import { useState, type FormEvent } from "react";
import { useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { isValidISODate } from "../lib/dates";
import type { Priority, Task, TaskKind, TaskStatus } from "../lib/types";
import { Modal } from "./ui";

export const KIND_LABEL: Record<TaskKind, string> = {
  assignment: "Assignment",
  homework: "Homework",
  exam: "Exam",
  project: "Project",
  todo: "To-do",
};
export const KIND_ICON: Record<TaskKind, string> = { assignment: "📝", homework: "📚", exam: "🎯", project: "🛠️", todo: "✅" };

export function TaskForm({ task, defaults, onClose }: { task?: Task; defaults?: Partial<Task>; onClose: () => void }) {
  const { insert, update, data } = useData();
  const { attempt } = useToast();
  const base = task ?? defaults ?? {};
  const [title, setTitle] = useState(base.title ?? "");
  const [description, setDescription] = useState(base.description ?? "");
  const [subject, setSubject] = useState(base.subject ?? "");
  const [kind, setKind] = useState<TaskKind>(base.kind ?? "assignment");
  const [status, setStatus] = useState<TaskStatus>(base.status ?? "todo");
  const [priority, setPriority] = useState<Priority>(base.priority ?? "medium");
  const [due, setDue] = useState(base.due_date ?? "");
  const [saving, setSaving] = useState(false);

  const subjects = [...new Set(data.tasks.map((t) => t.subject).filter(Boolean))].sort();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean || saving) return;
    if (due && !isValidISODate(due)) return;
    setSaving(true);
    const completed_at = status === "completed" ? (task?.status === "completed" ? task.completed_at : new Date().toISOString()) : null;
    const row = {
      title: clean,
      description: description.trim(),
      subject: subject.trim(),
      kind,
      status,
      priority,
      due_date: due || null,
      completed_at,
    };
    const ok = await attempt(() => (task ? update("tasks", task.id, row) : insert("tasks", row)), task ? "Task updated" : "Task added");
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Modal title={task ? "Edit task" : "New task"} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <label className="field">
          <span>Title *</span>
          <input value={title} maxLength={300} required onChange={(e) => setTitle(e.target.value)} placeholder="e.g. DBMS assignment 3" />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as TaskKind)}>
              {(Object.keys(KIND_LABEL) as TaskKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_ICON[k]} {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Subject</span>
            <input value={subject} maxLength={120} list="subject-list" onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS" />
            <datalist id="subject-list">
              {subjects.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Due date</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="field">
            <span>Priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
        <div className="field">
          <span>Status</span>
          <div className="segmented" role="radiogroup" aria-label="Status">
            {(["todo", "in_progress", "completed"] as TaskStatus[]).map((s) => (
              <button type="button" role="radio" aria-checked={status === s} key={s} className={status === s ? "is-on" : ""} onClick={() => setStatus(s)}>
                {s === "todo" ? "To do" : s === "in_progress" ? "Ongoing" : "Completed"}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>Notes</span>
          <textarea rows={3} value={description} maxLength={10000} onChange={(e) => setDescription(e.target.value)} placeholder="Questions, pages, submission link…" />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!title.trim() || saving}>
            {saving ? "Saving…" : task ? "Save" : "Add task"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Status change helper shared by list, board and dashboard. */
export function statusPatch(task: Task, status: TaskStatus): Partial<Task> {
  return {
    status,
    completed_at: status === "completed" ? (task.status === "completed" ? task.completed_at : new Date().toISOString()) : null,
  };
}
