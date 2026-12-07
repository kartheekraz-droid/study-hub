# Study Hub

Your personal college portal. It runs on your own machine and works from your phone and laptop.

**✨ Create (landing page):** type a topic, paste your notes or the assignment question, then click once. You get a ready-to-submit **PowerPoint, Word or PDF** with a cover page (your name, course, college), contents, sections, references and page numbers. Slides include speaker notes.

| Page | What it does |
|---|---|
| **Create** | One-click PPT / Word / PDF. Presets (seminar, assignment, project report). Upload a .txt/.md file. Edit the content and re-download in any format without regenerating. History of everything you've made. "Add to tasks" turns a document into a submission task. |
| **Today** | Dashboard: study time vs. daily goal, tasks due / delayed, habits done, study streak, today's focus list, the week's study chart. |
| **Tasks** | Assignments, homework, exams, projects, to-dos. Status: **To do → Ongoing → Completed**. Overdue open tasks are flagged **Delayed** automatically. Completed-late tasks are marked "(late)". List or board view, search, filters, priorities, subjects. |
| **Study** | Pomodoro timer (keeps running across pages and after closing the tab, logs itself when done) and stopwatch. Manual logging. Charts of minutes per day (7 / 30 days) against your goal, plus a per-subject breakdown. |
| **Habits** | Daily habits with a 7-day check grid, current and best streaks, 30-day completion rate, archive. |
| **Notes** | Notes with subjects, search, pin and autosave. Markdown preview. **Flashcards** from any note. **Make PPT/Doc** sends a note straight to the generator. |
| **Settings** | Cover-page details, daily goal, timer lengths, light/dark/auto theme, backup export/import. |

It can be installed on your phone's home screen like an app (Share → Add to Home Screen).

---

## 1. Start it

```bash
cd ~/myprojects/study-hub
./start.sh
```

It prints two addresses:

- **Laptop:** http://localhost:8000
- **Phone (same Wi-Fi):** http://YOUR-LAPTOP-IP:8000

The first run installs everything automatically. Other modes:

```bash
./start.sh dev    # hot reload while editing code (http://localhost:5173)
./start.sh test   # run all tests
```

## 2. Turn on AI writing (Claude)

Without AI, the generator still works offline: it organises your notes into sections (headings like `# Topic` or `Topic:` become sections). With Claude it writes full, accurate content.

Easiest (no key to copy): install the Anthropic CLI, then sign in once in your terminal:

```bash
ant auth login
```

Alternatively, create `backend/.env` with `ANTHROPIC_API_KEY=sk-ant-...` (from console.anthropic.com).

Restart `./start.sh`. **Settings → AI document engine** should say "Claude is connected".

> Note: if Claude Code ever warns that its own `/login` is expiring or has ended, run `/login` in Claude Code first. Otherwise it can switch to this `ant` sign-in on its own, and your Claude Code usage would be billed to that Console account.

The model is Claude Opus 5.5 by default. You can change it in `backend/.env` with `CLAUDE_MODEL=` and `CLAUDE_EFFORT=low|medium|high`. Server-side refusal fallback is enabled. If anything goes wrong (offline, rate limit, bad key), the app falls back to the offline builder and tells you why.

## 3. Sync phone + laptop with Supabase

Out of the box, data is saved **in each browser** (local mode). To have the **same data on every device**:

1. Create a free project at https://supabase.com.
2. In the project, go to **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**. This creates the tables, with row-level security so only you can see your data.
3. In **Project Settings → API**, copy the *Project URL* and the *anon public* key into `frontend/.env`:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
4. Restart `./start.sh`, then sign up in the app. Supabase emails you a confirmation link by default. You can switch that off under **Authentication → Providers → Email**.
5. Already have data in local mode? Use **Settings → Export backup** *before* step 4, then **Import backup** after signing in.

## 4. Use it from anywhere (not only home Wi-Fi)

Install [Tailscale](https://tailscale.com) (free) on your laptop and phone, and sign in on both. Then open `http://<laptop-tailscale-name>:8000` from anywhere. Your laptop has to be on with `./start.sh` running. Your data in Supabase is in the cloud either way.

---

## How it's built

```
study-hub/
├── start.sh                 one-command launcher
├── supabase/schema.sql      tables + row-level security
├── backend/                 Python · FastAPI
│   ├── app/main.py          API + serves the built React app
│   ├── app/ai.py            Claude (structured JSON output) + fallbacks
│   ├── app/offline.py       offline outline / flashcard builder
│   ├── app/render.py        PPTX (python-pptx), DOCX (python-docx), PDF (reportlab)
│   └── tests/               pytest
└── frontend/                React 19 · TypeScript · Vite
    └── src/
        ├── pages/           Create, Today, Tasks, Study, Habits, Notes, Settings, Login
        ├── context/         data store, timer, settings, toasts
        └── lib/             Supabase / localStorage repos, dates, stats, backups
```

API: `GET /api/health`, `POST /api/outline`, `POST /api/render`, `POST /api/generate` (one call: context in, file out), `POST /api/flashcards`.

### Good to know

- Text files (.txt/.md) can be uploaded as context. For Word/PDF sources, copy and paste the text.
- Dates use your local calendar day (correct for IST at midnight).
- The timer and settings are per device. Tasks, notes, habits, study sessions and documents sync through Supabase.
- Always check AI-written content and references before submitting.
