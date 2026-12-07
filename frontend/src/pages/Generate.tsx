import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSettings, useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { createOutline, getHealth, renderDocument, saveBlob, type DocMeta, type Health } from "../lib/api";
import { addDays, relativeDay, todayISO } from "../lib/dates";
import type { DocFormat, DocTheme, GeneratedDoc, Outline, Tone } from "../lib/types";
import { EmptyState, Modal } from "../components/ui";

const FORMATS: { id: DocFormat; label: string; icon: string; hint: string }[] = [
  { id: "pptx", label: "PowerPoint", icon: "📊", hint: ".pptx slides" },
  { id: "docx", label: "Word", icon: "📄", hint: ".docx report" },
  { id: "pdf", label: "PDF", icon: "📕", hint: ".pdf handout" },
];

const PRESETS: { label: string; format: DocFormat; sections: number; tone: Tone }[] = [
  { label: "Seminar slides", format: "pptx", sections: 10, tone: "academic" },
  { label: "Assignment", format: "docx", sections: 6, tone: "academic" },
  { label: "Project report", format: "docx", sections: 12, tone: "professional" },
  { label: "Quick notes PDF", format: "pdf", sections: 5, tone: "simple" },
];

const THEMES: DocTheme[] = ["indigo", "emerald", "rose", "slate", "amber"];
const FORMAT_LABEL: Record<DocFormat, string> = { pptx: "PPT", docx: "Word", pdf: "PDF" };
const MAX_CONTEXT = 30000;

type Busy = null | "outline" | "render";

interface PrefillState {
  topic?: string;
  context?: string;
}

export default function Generate() {
  const { settings } = useSettings();
  const { data, insert, update, remove } = useData();
  const { notify, attempt } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const prefill = (location.state ?? {}) as PrefillState;
  const [topic, setTopic] = useState(prefill.topic ?? "");
  const [context, setContext] = useState(prefill.context ?? "");
  const [format, setFormat] = useState<DocFormat>("pptx");
  const [sections, setSections] = useState(8);
  const [tone, setTone] = useState<Tone>("academic");
  const [audience, setAudience] = useState("");
  const [includeRefs, setIncludeRefs] = useState(true);
  const [theme, setTheme] = useState<DocTheme>(settings.docTheme);
  const [author, setAuthor] = useState(settings.name);
  const [course, setCourse] = useState(settings.course);
  const [institution, setInstitution] = useState(settings.institution);
  const [showOptions, setShowOptions] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [current, setCurrent] = useState<{ doc: GeneratedDoc; warning: string | null } | null>(null);
  const [editing, setEditing] = useState<GeneratedDoc | null>(null);
  const [health, setHealth] = useState<Health | null | "down">(null);
  const abortRef = useRef<AbortController | null>(null);

  // Consume router prefill once so a refresh doesn't re-apply it.
  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    const ac = new AbortController();
    getHealth(ac.signal)
      .then(setHealth)
      .catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === "AbortError")) setHealth("down");
      });
    return () => ac.abort();
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const meta: DocMeta = { author: author.trim(), course: course.trim(), institution: institution.trim(), theme };

  const history = useMemo(
    () => [...data.documents].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
    [data.documents],
  );

  async function download(doc: GeneratedDoc | { outline: Outline }, fmt: DocFormat, signal?: AbortSignal) {
    const file = await renderDocument(fmt, doc.outline, meta, signal);
    saveBlob(file.blob, file.filename);
  }

  async function generate() {
    const t = topic.trim();
    if (!t) {
      notify("Type a topic first, e.g. “Cloud computing in healthcare”.", "error");
      return;
    }
    if (busy) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy("outline");
    setCurrent(null);
    await attempt(async () => {
      try {
        const res = await createOutline(
          { topic: t, context: context.trim(), format, sections, tone, audience: audience.trim(), include_references: includeRefs },
          ac.signal,
        );
        setBusy("render");
        await download({ outline: res.outline }, format, ac.signal);
        let doc: GeneratedDoc = {
          id: "unsaved",
          title: res.outline.title,
          topic: t,
          format,
          source: res.source,
          outline: res.outline,
          created_at: new Date().toISOString(),
        };
        try {
          doc = await insert("documents", { title: doc.title, topic: t, format, source: res.source, outline: res.outline });
        } catch (e) {
          notify(`Downloaded, but not saved to history: ${e instanceof Error ? e.message : e}`, "error");
        }
        setCurrent({ doc, warning: res.warning });
        notify(`${FORMAT_LABEL[format]} ready: ${res.outline.title}`, "success");
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
        setBusy(null);
      }
    });
  }

  function cancel() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(null);
    notify("Cancelled.", "info");
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 2_000_000) {
      notify("That file is too big. Use a .txt or .md file under 2 MB.", "error");
      return;
    }
    if (!/\.(txt|md|markdown|csv)$/i.test(file.name) && !file.type.startsWith("text/")) {
      notify("Only text files (.txt, .md) can be read. For Word/PDF, copy and paste the text.", "error");
      return;
    }
    const text = await file.text();
    const merged = (context ? context + "\n\n" : "") + text;
    if (merged.length > MAX_CONTEXT) notify(`Context trimmed to ${MAX_CONTEXT.toLocaleString()} characters.`, "info");
    setContext(merged.slice(0, MAX_CONTEXT));
    if (!topic.trim()) setTopic(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 300));
  }

  async function addTask(doc: GeneratedDoc) {
    await attempt(
      () =>
        insert("tasks", {
          title: `Submit: ${doc.title}`.slice(0, 300),
          description: `Generated ${FORMAT_LABEL[doc.format]} on ${new Date(doc.created_at).toLocaleDateString()}`,
          subject: course.trim(),
          kind: "assignment",
          status: "in_progress",
          priority: "medium",
          due_date: addDays(todayISO(), 3),
          completed_at: null,
        }),
      "Added to Tasks (due in 3 days, change it any time).",
    );
  }

  const busyLabel = busy === "outline" ? (health && health !== "down" && health.ai.enabled ? "Claude is writing your content…" : "Building your content…") : "Designing your file…";

  return (
    <div className="page">
      <section className="hero">
        <h1>What do you need to submit?</h1>
        <p className="muted">Give a topic and any notes. One click gives you a ready-to-submit PowerPoint, Word or PDF.</p>
        {health === "down" && (
          <p className="callout callout-error">The backend isn't running, so generation won't work. Start it with ./start.sh.</p>
        )}
        {health && health !== "down" && !health.ai.enabled && (
          <p className="callout">
            AI is off, so documents use the offline builder (your notes, organised into sections). For full AI writing, sign in with{" "}
            <code>ant auth login</code> or set <code>ANTHROPIC_API_KEY</code>, then restart the backend.
          </p>
        )}
      </section>

      <section className="card gen-card">
        <div className="preset-row" role="group" aria-label="Presets">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="chip"
              onClick={() => {
                setFormat(p.format);
                setSections(p.sections);
                setTone(p.tone);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <label className="field">
          <span>Topic</span>
          <input
            value={topic}
            maxLength={300}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Applications of IoT in Smart Agriculture"
            onKeyDown={(e) => e.key === "Enter" && void generate()}
          />
        </label>

        <label className="field">
          <span className="field-row">
            Context / notes / question <em className="muted">(optional, but better results)</em>
            <span className="muted small">
              {context.length.toLocaleString()}/{MAX_CONTEXT.toLocaleString()}
            </span>
          </span>
          <textarea
            value={context}
            maxLength={MAX_CONTEXT}
            rows={7}
            onChange={(e) => setContext(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && void generate()}
            placeholder={"Paste the assignment question, your class notes, or the points you want covered.\nTip: lines like “# Heading” or “Heading:” become sections."}
          />
        </label>
        <div className="row wrap gap-s">
          <label className="btn btn-ghost btn-sm file-btn">
            📎 Add a .txt / .md file
            <input type="file" accept=".txt,.md,.markdown,.csv,text/plain,text/markdown" onChange={(e) => void onFile(e)} hidden />
          </label>
          {context && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setContext("")}>
              Clear notes
            </button>
          )}
        </div>

        <div className="format-picker" role="radiogroup" aria-label="Format">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={format === f.id}
              className={`format-opt ${format === f.id ? "is-on" : ""}`}
              onClick={() => setFormat(f.id)}
            >
              <span className="format-icon" aria-hidden="true">
                {f.icon}
              </span>
              <strong>{f.label}</strong>
              <span className="muted small">{f.hint}</span>
            </button>
          ))}
        </div>

        <button type="button" className="link-btn" onClick={() => setShowOptions((v) => !v)} aria-expanded={showOptions}>
          {showOptions ? "▾" : "▸"} Options: {sections} {format === "pptx" ? "slides" : "sections"}, {tone}, {theme} theme
          {author ? `, by ${author}` : ""}
        </button>

        {showOptions && (
          <div className="options-grid">
            <label className="field">
              <span>
                {format === "pptx" ? "Slides" : "Sections"}: {sections}
              </span>
              <input type="range" min={3} max={20} value={sections} onChange={(e) => setSections(Number(e.target.value))} />
            </label>
            <label className="field">
              <span>Tone</span>
              <select value={tone} onChange={(e) => setTone(e.target.value as Tone)}>
                <option value="academic">Academic</option>
                <option value="simple">Simple / easy to read</option>
                <option value="professional">Professional</option>
                <option value="creative">Creative</option>
              </select>
            </label>
            <label className="field">
              <span>Audience</span>
              <input value={audience} maxLength={200} onChange={(e) => setAudience(e.target.value)} placeholder="e.g. 2nd year CSE students" />
            </label>
            <div className="field">
              <span>Colour theme</span>
              <div className="swatches" role="radiogroup" aria-label="Colour theme">
                {THEMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={theme === t}
                    aria-label={t}
                    className={`swatch swatch-${t} ${theme === t ? "is-on" : ""}`}
                    onClick={() => setTheme(t)}
                  />
                ))}
              </div>
            </div>
            <label className="field">
              <span>Your name (cover page)</span>
              <input value={author} maxLength={120} onChange={(e) => setAuthor(e.target.value)} />
            </label>
            <label className="field">
              <span>Course / subject</span>
              <input value={course} maxLength={120} onChange={(e) => setCourse(e.target.value)} />
            </label>
            <label className="field">
              <span>College</span>
              <input value={institution} maxLength={160} onChange={(e) => setInstitution(e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={includeRefs} onChange={(e) => setIncludeRefs(e.target.checked)} /> Include references
            </label>
          </div>
        )}

        {busy ? (
          <div className="busy">
            <div className="spinner" aria-hidden="true" />
            <span>{busyLabel}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => void generate()}>
            ✨ Generate {FORMAT_LABEL[format]}
          </button>
        )}
      </section>

      {current && (
        <section className="card result" aria-live="polite">
          <div className="row between wrap gap-s">
            <div>
              <h2>{current.doc.title}</h2>
              <p className="muted small">
                {current.doc.outline.sections.length} sections · {current.doc.source === "ai" ? "written by Claude" : "offline builder"} · downloaded
              </p>
            </div>
            <div className="row wrap gap-s">
              {FORMATS.map((f) => (
                <button key={f.id} className="btn btn-sm" onClick={() => void attempt(() => download(current.doc, f.id))}>
                  {f.icon} {FORMAT_LABEL[f.id]}
                </button>
              ))}
            </div>
          </div>
          {current.warning && <p className="callout">{current.warning}</p>}
          <ol className="outline-preview">
            {current.doc.outline.sections.map((s, i) => (
              <li key={i}>
                <strong>{s.heading}</strong>
                {s.bullets.length > 0 && <span className="muted"> · {s.bullets.slice(0, 2).join(" · ")}</span>}
              </li>
            ))}
          </ol>
          <div className="row wrap gap-s">
            {current.doc.id !== "unsaved" && (
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(current.doc)}>
                ✏️ Edit content
              </button>
            )}
            <button className="btn btn-ghost btn-sm" onClick={() => void addTask(current.doc)}>
              📋 Add to tasks
            </button>
          </div>
        </section>
      )}

      <section>
        <h2 className="section-title">Recent documents</h2>
        {history.length === 0 ? (
          <EmptyState icon="🗂️" title="Nothing generated yet">
            <p className="muted">Every file you create is saved here so you can re-download it as PPT, Word or PDF without regenerating.</p>
          </EmptyState>
        ) : (
          <ul className="list">
            {history.slice(0, 30).map((doc) => (
              <li key={doc.id} className="list-item">
                <div className="list-main">
                  <strong className="truncate">{doc.title}</strong>
                  <span className="muted small">
                    {FORMAT_LABEL[doc.format]} · {relativeDay(toLocalDay(doc.created_at))} ·{" "}
                    {doc.source === "ai" ? "AI" : "offline"}
                  </span>
                </div>
                <div className="row gap-xs wrap">
                  {FORMATS.map((f) => (
                    <button key={f.id} className="btn btn-xs" title={`Download as ${f.label}`} onClick={() => void attempt(() => download(doc, f.id))}>
                      {FORMAT_LABEL[f.id]}
                    </button>
                  ))}
                  <button className="icon-btn" aria-label={`Edit ${doc.title}`} onClick={() => setEditing(doc)}>
                    ✏️
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Delete ${doc.title}`}
                    onClick={() => {
                      if (confirm(`Delete “${doc.title}” from history?`)) {
                        void attempt(async () => {
                          await remove("documents", doc.id);
                          if (current?.doc.id === doc.id) setCurrent(null);
                        });
                      }
                    }}
                  >
                    🗑️
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <OutlineEditor
          doc={editing}
          onClose={() => setEditing(null)}
          onSave={async (outline) => {
            const saved = await attempt(() => update("documents", editing.id, { outline, title: outline.title }), "Saved. Download again to get the updated file.");
            if (saved) {
              if (current?.doc.id === saved.id) setCurrent({ ...current, doc: saved });
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}

function toLocalDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return todayISO();
  return todayISO(d);
}

function OutlineEditor({ doc, onClose, onSave }: { doc: GeneratedDoc; onClose: () => void; onSave: (o: Outline) => Promise<void> }) {
  const [draft, setDraft] = useState<Outline>(() => structuredCloneSafe(doc.outline));
  const [saving, setSaving] = useState(false);

  const setSection = (i: number, patch: Partial<Outline["sections"][number]>) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));

  const valid = draft.title.trim() && draft.sections.length > 0 && draft.sections.every((s) => s.heading.trim());

  return (
    <Modal title="Edit content" onClose={onClose} wide>
      <div className="editor">
        <label className="field">
          <span>Title</span>
          <input value={draft.title} maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label className="field">
          <span>Subtitle</span>
          <input value={draft.subtitle} maxLength={300} onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })} />
        </label>
        {draft.sections.map((s, i) => (
          <fieldset key={i} className="section-edit">
            <legend>
              Section {i + 1}
              <span className="row gap-xs">
                <button type="button" className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => setDraft((d) => ({ ...d, sections: move(d.sections, i, i - 1) }))}>
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Move down"
                  disabled={i === draft.sections.length - 1}
                  onClick={() => setDraft((d) => ({ ...d, sections: move(d.sections, i, i + 1) }))}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Remove section"
                  disabled={draft.sections.length <= 1}
                  onClick={() => setDraft((d) => ({ ...d, sections: d.sections.filter((_, j) => j !== i) }))}
                >
                  🗑️
                </button>
              </span>
            </legend>
            <input value={s.heading} maxLength={200} aria-label="Heading" onChange={(e) => setSection(i, { heading: e.target.value })} />
            <textarea rows={3} value={s.paragraph} maxLength={6000} aria-label="Paragraph" placeholder="Paragraph (used in Word / PDF)" onChange={(e) => setSection(i, { paragraph: e.target.value })} />
            <textarea
              rows={4}
              aria-label="Bullet points"
              placeholder="Bullet points, one per line (used on slides)"
              value={s.bullets.join("\n")}
              onChange={(e) => setSection(i, { bullets: e.target.value.split("\n").slice(0, 12) })}
            />
          </fieldset>
        ))}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={draft.sections.length >= 40}
          onClick={() => setDraft((d) => ({ ...d, sections: [...d.sections, { heading: "New section", paragraph: "", bullets: [], speaker_notes: "" }] }))}
        >
          + Add section
        </button>
        <label className="field">
          <span>References (one per line)</span>
          <textarea rows={3} value={draft.references.join("\n")} onChange={(e) => setDraft({ ...draft, references: e.target.value.split("\n").slice(0, 30) })} />
        </label>
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={!valid || saving}
          onClick={async () => {
            setSaving(true);
            const clean: Outline = {
              ...draft,
              title: draft.title.trim(),
              subtitle: draft.subtitle.trim(),
              sections: draft.sections.map((s) => ({ ...s, heading: s.heading.trim(), bullets: s.bullets.map((b) => b.trim()).filter(Boolean) })),
              references: draft.references.map((r) => r.trim()).filter(Boolean),
            };
            await onSave(clean);
            setSaving(false);
          }}
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const copy = [...arr];
  const [item] = copy.splice(from, 1);
  if (item !== undefined) copy.splice(to, 0, item);
  return copy;
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
