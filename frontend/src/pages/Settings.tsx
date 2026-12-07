import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSettings, useToast } from "../context/AppContext";
import { useData } from "../context/DataContext";
import { getHealth, saveBlob, type Health } from "../lib/api";
import { parseBackup, type Backup } from "../lib/backup";
import { todayISO } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { TABLE_NAMES, type DocTheme, type TableName, type Tables } from "../lib/types";

export default function Settings() {
  const { settings, setSettings } = useSettings();
  const { data, mode, insert } = useData();
  const { attempt, notify } = useToast();
  const [health, setHealth] = useState<Health | "down" | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ac = new AbortController();
    getHealth(ac.signal).then(setHealth, (e: unknown) => {
      if (!(e instanceof DOMException && e.name === "AbortError")) setHealth("down");
    });
    void supabase?.auth.getUser().then(({ data: d }) => setEmail(d.user?.email ?? null));
    return () => ac.abort();
  }, []);

  function exportData() {
    const backup: Backup = { app: "study-hub", version: 1, exported_at: new Date().toISOString(), data };
    saveBlob(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), `study-hub-backup-${todayISO()}.json`);
  }

  async function importData(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    await attempt(async () => {
      const { backup, skipped } = parseBackup(await file.text());
      let added = 0;
      // habits before habit_logs so the foreign key holds
      for (const table of TABLE_NAMES) {
        const existing = new Set((data[table] as { id: string }[]).map((r) => r.id));
        for (const row of backup.data[table] as Tables[TableName][]) {
          if (existing.has(row.id)) continue;
          await insert(table, row as never);
          added += 1;
        }
      }
      notify(`Imported ${added} item${added === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} invalid` : ""}.`, "success");
    });
    setImporting(false);
  }

  return (
    <div className="page narrow">
      <h1>Settings</h1>

      <section className="card form">
        <h2>Your details</h2>
        <p className="muted small">Used on the cover page of generated documents.</p>
        <label className="field">
          <span>Name</span>
          <input value={settings.name} maxLength={120} onChange={(e) => setSettings({ name: e.target.value })} placeholder="Your full name" />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Course / branch</span>
            <input value={settings.course} maxLength={120} onChange={(e) => setSettings({ course: e.target.value })} placeholder="e.g. B.Tech CSE, 3rd year" />
          </label>
          <label className="field">
            <span>College</span>
            <input value={settings.institution} maxLength={160} onChange={(e) => setSettings({ institution: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>Default document theme</span>
          <select value={settings.docTheme} onChange={(e) => setSettings({ docTheme: e.target.value as DocTheme })}>
            {(["indigo", "emerald", "rose", "slate", "amber"] as DocTheme[]).map((t) => (
              <option key={t} value={t}>
                {t[0]!.toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="card form">
        <h2>Study</h2>
        <div className="grid-3">
          <NumberField label="Daily goal (min)" value={settings.dailyGoalMinutes} min={10} max={960} onChange={(v) => setSettings({ dailyGoalMinutes: v })} />
          <NumberField label="Focus (min)" value={settings.pomodoroMinutes} min={1} max={180} onChange={(v) => setSettings({ pomodoroMinutes: v })} />
          <NumberField label="Break (min)" value={settings.breakMinutes} min={1} max={60} onChange={(v) => setSettings({ breakMinutes: v })} />
        </div>
        <div className="field">
          <span>Appearance</span>
          <div className="segmented" role="radiogroup" aria-label="Appearance">
            {(["system", "light", "dark"] as const).map((a) => (
              <button key={a} role="radio" aria-checked={settings.appearance === a} className={settings.appearance === a ? "is-on" : ""} onClick={() => setSettings({ appearance: a })}>
                {a === "system" ? "Auto" : a === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>Data & sync</h2>
        {mode === "supabase" ? (
          <p>
            ☁️ Synced with Supabase{email ? ` as ${email}` : ""}. Your phone and laptop see the same data.
          </p>
        ) : (
          <p className="callout">
            💾 Local mode: data is stored only in this browser. To use the same data on your phone and laptop, add your Supabase keys to <code>frontend/.env</code> (see
            README) and restart.
          </p>
        )}
        <div className="row wrap gap-s">
          <button className="btn" onClick={exportData}>
            ⬇️ Export backup
          </button>
          <button className="btn" disabled={importing} onClick={() => fileRef.current?.click()}>
            {importing ? "Importing…" : "⬆️ Import backup"}
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void importData(e)} />
          {supabase && (
            <button className="btn btn-ghost" onClick={() => void supabase?.auth.signOut()}>
              Sign out
            </button>
          )}
        </div>
        <p className="muted small">Import adds items that aren't already here; it never deletes anything. Tip: export from local mode, then import after switching to Supabase.</p>
      </section>

      <section className="card">
        <h2>AI document engine</h2>
        {health === null ? (
          <p className="muted">Checking…</p>
        ) : health === "down" ? (
          <p className="text-danger">Backend not reachable. Run ./start.sh from the project folder.</p>
        ) : health.ai.enabled ? (
          <p>✅ Claude is connected ({health.ai.model}).</p>
        ) : (
          <p>
            ⚠️ AI off ({health.ai.reason}). Documents use the offline builder. Run <code>ant auth login</code> or set <code>ANTHROPIC_API_KEY</code> in <code>backend/.env</code>, then restart.
          </p>
        )}
      </section>
    </div>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const n = Number(text);
          if (text.trim() === "" || !Number.isFinite(n)) setText(String(value));
          else {
            const clamped = Math.min(max, Math.max(min, Math.round(n)));
            setText(String(clamped));
            onChange(clamped);
          }
        }}
      />
    </label>
  );
}
