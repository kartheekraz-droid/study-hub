import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import { addDays, todayISO } from "./lib/dates";
import { LocalRepo } from "./lib/store";

const outline = {
  title: "Cloud Computing",
  subtitle: "An academic overview",
  sections: [
    { heading: "Introduction", paragraph: "p", bullets: ["a", "b"], speaker_notes: "" },
    { heading: "Conclusion", paragraph: "p", bullets: ["c"], speaker_notes: "" },
  ],
  references: [],
};

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

function mockBackend(over: Partial<Record<string, Handler>> = {}) {
  const routes: Record<string, Handler> = {
    "/api/health": () => Response.json({ status: "ok", ai: { enabled: true, model: "claude-opus-5-5", reason: null } }),
    "/api/outline": () => Response.json({ outline, source: "ai", warning: null }),
    "/api/render": () =>
      new Response(new Blob(["PK fake"]), {
        headers: { "Content-Disposition": 'attachment; filename="Cloud-Computing.pptx"' },
      }),
    "/api/flashcards": () => Response.json({ cards: [{ question: "What is RAM?", answer: "Memory" }], source: "ai", warning: null }),
    ...over,
  };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const h = routes[url];
    if (!h) throw new TypeError("Failed to fetch");
    return h(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderApp(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes repo={new LocalRepo()} />
    </MemoryRouter>,
  );
}

const stored = (table: string) => JSON.parse(localStorage.getItem(`studyhub:data:${table}`) ?? "[]") as Record<string, unknown>[];
const calls = (url: string) => fetchMock.mock.calls.filter((c) => c[0] === url);

beforeEach(() => {
  mockBackend();
  vi.stubGlobal("confirm", () => true);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Create (landing page)", () => {
  it("generates a document in one click, downloads it and saves history", async () => {
    const user = userEvent.setup();
    renderApp("/");
    await user.type(await screen.findByLabelText("Topic"), "Cloud Computing");
    await user.type(screen.getByPlaceholderText(/Paste the assignment question/), "IaaS PaaS SaaS");
    await user.click(screen.getByRole("radio", { name: /Word/ }));
    await user.click(screen.getByRole("button", { name: /Generate Word/ }));

    expect(await screen.findByRole("heading", { name: "Cloud Computing" })).toBeInTheDocument();
    const outlineBody = JSON.parse(calls("/api/outline")[0]![1]!.body as string);
    expect(outlineBody).toMatchObject({ topic: "Cloud Computing", context: "IaaS PaaS SaaS", format: "docx", sections: 8 });
    const renderBody = JSON.parse(calls("/api/render")[0]![1]!.body as string);
    expect(renderBody.format).toBe("docx");
    expect(renderBody.outline.title).toBe("Cloud Computing");
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(stored("documents")).toHaveLength(1);

    // re-download the same content as PDF without calling the AI again
    await user.click(screen.getByTitle("Download as PDF"));
    await waitFor(() => expect(calls("/api/render")).toHaveLength(2));
    expect(calls("/api/outline")).toHaveLength(1);
    expect(JSON.parse(calls("/api/render")[1]![1]!.body as string).format).toBe("pdf");
  });

  it("asks for a topic instead of calling the backend", async () => {
    const user = userEvent.setup();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: /Generate PPT/ }));
    expect(await screen.findByText(/Type a topic first/)).toBeInTheDocument();
    expect(calls("/api/outline")).toHaveLength(0);
  });

  it("shows a clear error when the backend is down", async () => {
    mockBackend({ "/api/health": () => new Response("", { status: 502 }), "/api/outline": () => Promise.reject(new TypeError("Failed to fetch")) });
    const user = userEvent.setup();
    renderApp("/");
    expect(await screen.findByText(/backend isn't running/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Topic"), "X");
    await user.click(screen.getByRole("button", { name: /Generate PPT/ }));
    expect(await screen.findByText(/Can't reach the Study Hub server/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generate PPT/ })).toBeEnabled();
  });

  it("shows backend validation errors", async () => {
    mockBackend({ "/api/outline": () => Response.json({ detail: [{ loc: ["body", "topic"], msg: "too long" }] }, { status: 422 }) });
    const user = userEvent.setup();
    renderApp("/");
    await user.type(await screen.findByLabelText("Topic"), "X");
    await user.click(screen.getByRole("button", { name: /Generate PPT/ }));
    expect(await screen.findByText("topic: too long")).toBeInTheDocument();
  });
});

describe("Tasks", () => {
  it("adds a task, shows it as delayed when overdue, and completes it", async () => {
    const user = userEvent.setup();
    renderApp("/tasks");
    await user.click(await screen.findByRole("button", { name: "Add your first task" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title *"), "DBMS assignment");
    await user.type(within(dialog).getByLabelText("Due date"), addDays(todayISO(), -2));
    await user.click(within(dialog).getByRole("button", { name: "Add task" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const row = screen.getByText("DBMS assignment").closest("li")!;
    expect(within(row).getByText("Delayed")).toBeInTheDocument();

    await user.click(within(row).getByRole("checkbox"));
    await waitFor(() => expect(within(screen.getByText("DBMS assignment").closest("li")!).getByText(/Completed/)).toBeInTheDocument());
    expect(screen.getByText(/\(late\)/)).toBeInTheDocument();
    expect(stored("tasks")[0]).toMatchObject({ status: "completed" });
    expect(stored("tasks")[0]!.completed_at).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /Delayed/ }));
    expect(screen.getByText("No tasks match these filters")).toBeInTheDocument();
  });

  it("moves a task between columns on the board", async () => {
    const user = userEvent.setup();
    await new LocalRepo().insert("tasks", {
      title: "Lab record",
      description: "",
      subject: "Physics",
      kind: "homework",
      status: "todo",
      priority: "high",
      due_date: null,
      completed_at: null,
    });
    renderApp("/tasks");
    await user.click(await screen.findByRole("radio", { name: "Board" }));
    await user.selectOptions(screen.getByLabelText("Status of Lab record"), "in_progress");
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Ongoing" })).getByText("Lab record")).toBeInTheDocument());
  });
});

describe("Habits & dashboard", () => {
  it("adds a habit, checks it today and shows the streak on the dashboard", async () => {
    const user = userEvent.setup();
    const view = renderApp("/habits");
    await user.click(await screen.findByRole("button", { name: /Read 20 pages/ }));
    const today = await screen.findByRole("button", { name: new RegExp(`Read 20 pages on .*${new Date().getDate()}`) });
    await user.click(today);
    await waitFor(() => expect(today).toHaveAttribute("aria-pressed", "true"));
    // double-toggle back off and on again
    await user.click(today);
    await waitFor(() => expect(today).toHaveAttribute("aria-pressed", "false"));
    await user.click(today);
    await waitFor(() => expect(stored("habit_logs")).toHaveLength(1));
    view.unmount();

    renderApp("/dashboard");
    expect(await screen.findByText("1/1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Read 20 pages/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Study", () => {
  it("logs study time by hand", async () => {
    const user = userEvent.setup();
    renderApp("/study");
    await user.type(await screen.findByPlaceholderText("e.g. Maths"), "Maths");
    await user.type(screen.getByLabelText("Hours"), "1");
    await user.type(screen.getByLabelText("Minutes"), "30");
    await user.click(screen.getByRole("button", { name: "Add 1h 30m" }));
    expect(await screen.findByText("1h 30m · Maths")).toBeInTheDocument();
    expect(stored("study_sessions")[0]).toMatchObject({ minutes: 90, subject: "Maths", date: todayISO() });
  });

  it("logs a pomodoro that finished while the app was closed", async () => {
    localStorage.setItem(
      "studyhub:timer",
      JSON.stringify({ mode: "focus", running: true, startedAt: Date.now() - 26 * 60_000, accumulatedMs: 0, subject: "Physics" }),
    );
    renderApp("/study");
    await waitFor(() => expect(stored("study_sessions")).toHaveLength(1));
    expect(stored("study_sessions")[0]).toMatchObject({ minutes: 25, subject: "Physics" });
    await waitFor(() => expect(JSON.parse(localStorage.getItem("studyhub:timer")!)).toMatchObject({ mode: "break", running: false }));
    // and only once, even after more renders
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(stored("study_sessions")).toHaveLength(1);
  });

  it("rejects more than 24 hours", async () => {
    const user = userEvent.setup();
    renderApp("/study");
    await user.type(await screen.findByLabelText("Hours"), "25");
    expect(screen.getByText(/at most 24 hours/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add session/ })).toBeDisabled();
  });
});

describe("Notes", () => {
  it("creates, autosaves, previews safely and makes flashcards", async () => {
    const user = userEvent.setup();
    renderApp("/notes");
    await user.click(await screen.findByRole("button", { name: "Write your first note" }));
    await user.type(screen.getByLabelText("Note title"), "OS basics");
    await user.type(screen.getByLabelText("Note content"), "RAM is memory. <img src=x onerror=alert(1)> **bold**");
    await waitFor(() => expect(stored("notes")[0]).toMatchObject({ title: "OS basics" }), { timeout: 3000 });
    await waitFor(() => expect(String(stored("notes")[0]!.content)).toContain("**bold**"), { timeout: 3000 });

    await user.click(screen.getByRole("button", { name: /Preview/ }));
    expect(document.querySelector(".note-preview img")).toBeNull();
    expect(screen.getByText("bold").tagName).toBe("STRONG");

    await user.click(screen.getByRole("button", { name: /Flashcards/ }));
    expect(await screen.findByText("What is RAM?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("Memory")).toBeInTheDocument();
  });

  it("sends a note to the generator", async () => {
    const user = userEvent.setup();
    await new LocalRepo().insert("notes", { title: "Photosynthesis", content: "Light reactions", subject: "Bio", pinned: false, updated_at: new Date().toISOString() });
    renderApp("/notes");
    await user.click(await screen.findByRole("button", { name: /Photosynthesis/ }));
    await user.click(screen.getByRole("button", { name: /Make PPT\/Doc/ }));
    expect(await screen.findByLabelText("Topic")).toHaveValue("Photosynthesis");
    expect(screen.getByPlaceholderText(/Paste the assignment question/)).toHaveValue("Light reactions");
  });
});

describe("Settings", () => {
  it("exports and re-imports a backup without duplicating", async () => {
    const user = userEvent.setup();
    await new LocalRepo().insert("tasks", { title: "Keep me", description: "", subject: "", kind: "todo", status: "todo", priority: "low", due_date: null, completed_at: null });
    let exported = "";
    URL.createObjectURL = vi.fn((b: Blob) => {
      void b.text().then((t) => (exported = t));
      return "blob:y";
    });
    renderApp("/settings");
    await user.click(await screen.findByRole("button", { name: /Export backup/ }));
    await waitFor(() => expect(exported).toContain("Keep me"));

    const file = new File([exported], "backup.json", { type: "application/json" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);
    expect(await screen.findByText(/Imported 0 items/)).toBeInTheDocument();
    expect(stored("tasks")).toHaveLength(1);
  });

  it("every page renders with no data", async () => {
    for (const path of ["/", "/dashboard", "/tasks", "/study", "/habits", "/notes", "/settings", "/unknown"]) {
      const v = renderApp(path);
      await waitFor(() => expect(document.querySelector(".page")).not.toBeNull());
      v.unmount();
    }
  });
});
