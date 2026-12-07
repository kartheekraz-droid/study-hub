import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { createFlashcards, type Flashcard } from "../lib/api";
import { relativeDay, todayISO } from "../lib/dates";
import { Markdown } from "../lib/markdown";
import type { Note } from "../lib/types";
import { EmptyState, Modal } from "../components/ui";

type Draft = Pick<Note, "title" | "content" | "subject">;

function localDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? todayISO() : todayISO(d);
}

export default function Notes() {
  const { data, insert, update, remove } = useData();
  const { attempt, notify } = useToast();
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [cards, setCards] = useState<{ cards: Flashcard[]; warning: string | null } | null>(null);
  const [cardsBusy, setCardsBusy] = useState(false);
  const version = useRef(0);
  const savedVersion = useRef(0);
  const draftRef = useRef<{ id: string; draft: Draft } | null>(null);

  const selected = data.notes.find((n) => n.id === selectedId) ?? null;
  const subjects = useMemo(() => [...new Set(data.notes.map((n) => n.subject.trim()).filter(Boolean))].sort(), [data.notes]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.notes
      .filter((n) => (subject === "all" || n.subject.trim() === subject) && (!q || `${n.title}\n${n.content}\n${n.subject}`.toLowerCase().includes(q)))
      .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : a.updated_at < b.updated_at ? 1 : -1));
  }, [data.notes, query, subject]);

  /** Persist the current draft if it has unsaved changes. */
  const flush = useCallback(async () => {
    const current = draftRef.current;
    if (!current || version.current === savedVersion.current) return;
    const v = version.current;
    setSaveState("saving");
    try {
      await update("notes", current.id, { ...current.draft, updated_at: new Date().toISOString() });
      savedVersion.current = Math.max(savedVersion.current, v);
      setSaveState(version.current === v ? "saved" : "dirty");
    } catch (e) {
      setSaveState("error");
      notify(`Note not saved: ${e instanceof Error ? e.message : e}`, "error");
    }
  }, [update, notify]);

  // Debounced autosave.
  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = setTimeout(() => void flush(), 700);
    return () => clearTimeout(t);
  }, [draft, saveState, flush]);

  // Save when leaving the page or hiding the tab.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && void flush();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  async function open(note: Note | null) {
    await flush();
    // Quietly drop a note that was created and left completely empty.
    if (selected && draft && !draft.title.trim() && !draft.content.trim() && selected.id !== note?.id) {
      await remove("notes", selected.id).catch(() => undefined);
    }
    setSelectedId(note?.id ?? null);
    const d = note ? { title: note.title, content: note.content, subject: note.subject } : null;
    setDraft(d);
    draftRef.current = note && d ? { id: note.id, draft: d } : null;
    version.current = savedVersion.current = 0;
    setSaveState("saved");
    setPreview(false);
  }

  function edit(patch: Partial<Draft>) {
    if (!draft || !selectedId) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    draftRef.current = { id: selectedId, draft: next };
    version.current += 1;
    setSaveState("dirty");
  }

  async function newNote() {
    const now = new Date().toISOString();
    const note = await attempt(() =>
      insert("notes", { title: "", content: "", subject: subject === "all" ? "" : subject, pinned: false, updated_at: now }),
    );
    if (note) await open(note);
  }

  async function makeCards() {
    if (!draft) return;
    const text = `${draft.title}\n${draft.content}`.trim();
    if (text.length < 20) {
      notify("Write a bit more in this note first.", "error");
      return;
    }
    setCardsBusy(true);
    const res = await attempt(() => createFlashcards(text.slice(0, 30000), 10));
    setCardsBusy(false);
    if (res) setCards({ cards: res.cards, warning: res.warning });
  }

  const editor = selected && draft && (
    <section className="card note-editor">
      <div className="row between gap-s wrap">
        <button className="btn btn-ghost btn-sm only-mobile" onClick={() => void open(null)}>
          ← All notes
        </button>
        <span className={`muted small save-${saveState}`} aria-live="polite">
          {saveState === "saving" ? "Saving…" : saveState === "dirty" ? "Unsaved…" : saveState === "error" ? "Not saved" : "Saved"}
        </span>
        <div className="row gap-xs wrap">
          <button className="btn btn-xs" onClick={() => setPreview((p) => !p)}>
            {preview ? "✏️ Edit" : "👁 Preview"}
          </button>
          <button className="btn btn-xs" aria-pressed={selected.pinned} onClick={() => void attempt(() => update("notes", selected.id, { pinned: !selected.pinned }))}>
            {selected.pinned ? "📌 Unpin" : "📌 Pin"}
          </button>
          <button className="btn btn-xs" disabled={cardsBusy} onClick={() => void makeCards()}>
            {cardsBusy ? "Making…" : "🃏 Flashcards"}
          </button>
          <button
            className="btn btn-xs"
            onClick={async () => {
              await flush();
              navigate("/", { state: { topic: draft.title.trim() || "My notes", context: draft.content.slice(0, 30000) } });
            }}
          >
            ✨ Make PPT/Doc
          </button>
          <button
            className="icon-btn"
            aria-label="Delete note"
            onClick={() => {
              if (!confirm("Delete this note?")) return;
              const id = selected.id;
              draftRef.current = null;
              version.current = savedVersion.current = 0;
              setSelectedId(null);
              setDraft(null);
              void attempt(() => remove("notes", id), "Note deleted");
            }}
          >
            🗑️
          </button>
        </div>
      </div>
      <input className="note-title" value={draft.title} maxLength={300} placeholder="Title" onChange={(e) => edit({ title: e.target.value })} aria-label="Note title" />
      <input className="note-subject" value={draft.subject} maxLength={120} list="note-subjects" placeholder="Subject (e.g. Physics)" onChange={(e) => edit({ subject: e.target.value })} aria-label="Subject" />
      <datalist id="note-subjects">
        {subjects.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {preview ? (
        <div className="note-preview">{draft.content.trim() ? <Markdown source={draft.content} /> : <p className="muted">Nothing to preview.</p>}</div>
      ) : (
        <textarea
          className="note-body"
          value={draft.content}
          maxLength={200000}
          placeholder={"Start writing…\n\n# Headings, - bullets, **bold** and `code` work in Preview."}
          onChange={(e) => edit({ content: e.target.value })}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "s") {
              e.preventDefault();
              void flush();
            }
          }}
          aria-label="Note content"
        />
      )}
    </section>
  );

  return (
    <div className="page">
      <div className={`page-head ${selected ? "hide-mobile" : ""}`}>
        <div>
          <h1>Notes</h1>
          <p className="muted">Class notes, homework details, ideas. Everything is searchable.</p>
        </div>
        <button className="btn btn-primary" onClick={() => void newNote()}>
          + New note
        </button>
      </div>

      <div className={`notes-layout ${selected ? "has-selection" : ""}`}>
        <aside className="notes-list">
          <input className="search" type="search" placeholder="Search notes…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search notes" />
          {subjects.length > 0 && (
            <div className="preset-row">
              {["all", ...subjects].map((s) => (
                <button key={s} className={`chip chip-sm ${subject === s ? "is-on" : ""}`} onClick={() => setSubject(s)} aria-pressed={subject === s}>
                  {s === "all" ? "All" : s}
                </button>
              ))}
            </div>
          )}
          {data.notes.length === 0 ? (
            <EmptyState icon="📝" title="No notes yet">
              <button className="btn btn-primary" onClick={() => void newNote()}>
                Write your first note
              </button>
            </EmptyState>
          ) : list.length === 0 ? (
            <p className="muted">No notes match.</p>
          ) : (
            <ul className="list">
              {list.map((n) => {
                const shown = n.id === selectedId && draft ? { ...n, ...draft } : n;
                return (
                  <li key={n.id}>
                    <button className={`note-item ${n.id === selectedId ? "is-on" : ""}`} onClick={() => void open(n)}>
                      <strong className="truncate">
                        {n.pinned && "📌 "}
                        {shown.title.trim() || "Untitled"}
                      </strong>
                      <span className="muted small truncate">{shown.content.slice(0, 90) || "Empty note"}</span>
                      <span className="muted small">
                        {shown.subject && `${shown.subject} · `}
                        {relativeDay(localDay(n.updated_at))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
        <div className="notes-main">{editor || <EmptyState icon="👈" title="Pick a note or create a new one" />}</div>
      </div>

      {cards && <FlashcardDeck cards={cards.cards} warning={cards.warning} onClose={() => setCards(null)} />}
    </div>
  );
}

function FlashcardDeck({ cards, warning, onClose }: { cards: Flashcard[]; warning: string | null; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const card = cards[i];
  const go = (n: number) => {
    setFlipped(false);
    setI((n + cards.length) % cards.length);
  };
  if (!card) return null;
  return (
    <Modal title={`Flashcards · ${i + 1}/${cards.length}`} onClose={onClose}>
      {warning && <p className="callout small">{warning}</p>}
      <button className={`flashcard ${flipped ? "is-flipped" : ""}`} onClick={() => setFlipped((f) => !f)} aria-label={flipped ? "Show question" : "Show answer"}>
        <span className="flashcard-label">{flipped ? "Answer" : "Question"}</span>
        <span className="flashcard-text">{flipped ? card.answer : card.question}</span>
        <span className="muted small">Tap to flip</span>
      </button>
      <div className="modal-actions">
        <button className="btn" onClick={() => go(i - 1)} disabled={cards.length < 2}>
          ← Prev
        </button>
        <span className="spacer" />
        <button className="btn btn-primary" onClick={() => go(i + 1)} disabled={cards.length < 2}>
          Next →
        </button>
      </div>
    </Modal>
  );
}
