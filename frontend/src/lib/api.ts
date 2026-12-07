import type { DocFormat, DocTheme, Outline, Tone } from "./types";

export interface OutlineRequest {
  topic: string;
  context: string;
  format: DocFormat;
  sections: number;
  tone: Tone;
  audience: string;
  include_references: boolean;
}

export interface DocMeta {
  author: string;
  course: string;
  institution: string;
  theme: DocTheme;
}

export interface OutlineResponse {
  outline: Outline;
  source: "ai" | "offline";
  warning: string | null;
}

export interface Flashcard {
  question: string;
  answer: string;
}

export interface Health {
  status: string;
  ai: { enabled: boolean; model: string | null; reason: string | null };
}

export class ApiError extends Error {}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === "object" && "detail" in body) {
      const detail = (body as { detail: unknown }).detail;
      if (typeof detail === "string") return detail;
      if (Array.isArray(detail)) {
        return detail
          .map((d: { loc?: unknown[]; msg?: string }) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg ?? "invalid"}`)
          .join("; ");
      }
    }
  } catch {
    /* not JSON */
  }
  return `Request failed (${res.status})`;
}

async function post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("Can't reach the Study Hub server. Is the backend running? (./start.sh)");
  }
  if (!res.ok) throw new ApiError(await errorMessage(res));
  return res;
}

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  const res = await fetch("/api/health", { signal });
  if (!res.ok) throw new ApiError(`Backend unhealthy (${res.status})`);
  return (await res.json()) as Health;
}

export async function createOutline(req: OutlineRequest, signal?: AbortSignal): Promise<OutlineResponse> {
  return (await (await post("/api/outline", req, signal)).json()) as OutlineResponse;
}

export async function renderDocument(
  format: DocFormat,
  outline: Outline,
  meta: DocMeta,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const res = await post("/api/render", { format, outline, meta }, signal);
  const blob = await res.blob();
  return { blob, filename: filenameFrom(res.headers.get("Content-Disposition"), `${outline.title}.${format}`) };
}

export async function createFlashcards(text: string, count: number, signal?: AbortSignal) {
  return (await (await post("/api/flashcards", { text, count }, signal)).json()) as {
    cards: Flashcard[];
    source: "ai" | "offline";
    warning: string | null;
  };
}

export function filenameFrom(header: string | null, fallback: string): string {
  if (header) {
    const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
    if (star?.[1]) {
      try {
        return decodeURIComponent(star[1]);
      } catch {
        /* malformed: fall back to plain filename */
      }
    }
    const plain = /filename="([^"]+)"/i.exec(header);
    if (plain?.[1]) return plain[1];
  }
  return fallback;
}

/** Save a blob as a file; works on desktop browsers, Android and iOS Safari. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: Safari needs the URL alive briefly after click().
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
