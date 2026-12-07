export type TaskStatus = "todo" | "in_progress" | "completed";
/** What the UI shows: a stored status, or "delayed" when an open task is past its due date. */
export type DisplayStatus = TaskStatus | "delayed";
export type TaskKind = "assignment" | "homework" | "exam" | "project" | "todo";
export type Priority = "low" | "medium" | "high";
export type DocFormat = "pptx" | "docx" | "pdf";
export type DocTheme = "indigo" | "emerald" | "rose" | "slate" | "amber";
export type Tone = "academic" | "simple" | "professional" | "creative";

export interface Task {
  id: string;
  title: string;
  description: string;
  subject: string;
  kind: TaskKind;
  status: TaskStatus;
  priority: Priority;
  /** Local calendar date YYYY-MM-DD */
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface StudySession {
  id: string;
  subject: string;
  minutes: number;
  date: string;
  note: string;
  created_at: string;
}

export interface Habit {
  id: string;
  name: string;
  emoji: string;
  color: string;
  archived: boolean;
  created_at: string;
}

export interface HabitLog {
  id: string;
  habit_id: string;
  date: string;
  created_at: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  subject: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface Section {
  heading: string;
  paragraph: string;
  bullets: string[];
  speaker_notes: string;
}

export interface Outline {
  title: string;
  subtitle: string;
  sections: Section[];
  references: string[];
}

export interface GeneratedDoc {
  id: string;
  title: string;
  topic: string;
  format: DocFormat;
  source: "ai" | "offline";
  outline: Outline;
  created_at: string;
}

export interface Tables {
  tasks: Task;
  study_sessions: StudySession;
  habits: Habit;
  habit_logs: HabitLog;
  notes: Note;
  documents: GeneratedDoc;
}

export type TableName = keyof Tables;
export const TABLE_NAMES: TableName[] = ["tasks", "study_sessions", "habits", "habit_logs", "notes", "documents"];

/** Fields the app supplies when creating a row (id / created_at are generated). */
export type NewRow<T> = Omit<T, "id" | "created_at">;
