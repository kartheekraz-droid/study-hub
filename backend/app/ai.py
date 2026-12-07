"""Claude integration. Every public function falls back to the offline
generators so the app keeps working without credentials or internet."""

from __future__ import annotations

import json
import logging
import os
import re
import threading
from pathlib import Path
from typing import Any

import anthropic
from pydantic import ValidationError

from . import offline
from .schemas import (
    Flashcard,
    FlashcardResponse,
    Outline,
    OutlineRequest,
    OutlineResponse,
)

log = logging.getLogger("study_hub.ai")

MODEL = os.getenv("CLAUDE_MODEL", "claude-opus-5-5")
EFFORT = os.getenv("CLAUDE_EFFORT", "medium")

_client: anthropic.Anthropic | None = None
_client_lock = threading.Lock()


class AIUnavailable(Exception):
    """Raised when Claude cannot produce a usable answer."""


def ai_disabled() -> bool:
    return os.getenv("AI_DISABLED", "").strip().lower() in {"1", "true", "yes"}


def _get_client() -> anthropic.Anthropic:
    global _client
    with _client_lock:
        if _client is None:
            # Zero-arg client: picks up ANTHROPIC_API_KEY or an `ant auth login` profile.
            _client = anthropic.Anthropic(timeout=180.0, max_retries=2)
        return _client


_NO_CREDENTIALS = "No Claude credentials found (run `ant auth login` or set ANTHROPIC_API_KEY)"
_last_auth_error: str | None = None


def _config_dir() -> Path:
    base = os.getenv("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(base) / "anthropic"


def has_credentials() -> bool:
    """Cheap local check mirroring the SDK's credential sources (env vars, then `ant auth login` profiles)."""
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "ANTHROPIC_FEDERATION_RULE_ID"):
        if os.getenv(var, "").strip():
            return True
    cfg = _config_dir()
    try:
        return cfg.is_dir() and any(cfg.iterdir())
    except OSError:
        return False


def ai_status() -> dict[str, Any]:
    if ai_disabled():
        return {"enabled": False, "model": None, "reason": "AI_DISABLED is set"}
    if not has_credentials():
        return {"enabled": False, "model": None, "reason": _NO_CREDENTIALS}
    if _last_auth_error:
        return {"enabled": False, "model": None, "reason": _last_auth_error}
    return {"enabled": True, "model": MODEL, "reason": None}


def _call_json(system: str, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
    global _last_auth_error
    if ai_disabled():
        raise AIUnavailable("AI is disabled (AI_DISABLED=1).")
    if not has_credentials():
        raise AIUnavailable(_NO_CREDENTIALS + ".")
    try:
        client = _get_client()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={
                "effort": EFFORT,
                "format": {"type": "json_schema", "schema": schema},
            },
            system=system,
            messages=[{"role": "user", "content": prompt}],
        )
    except anthropic.AuthenticationError as exc:
        _last_auth_error = "Claude credentials were rejected (run `ant auth login` again or check ANTHROPIC_API_KEY)"
        raise AIUnavailable(_last_auth_error + ".") from exc
    except anthropic.PermissionDeniedError as exc:
        raise AIUnavailable("This Claude account cannot use the configured model.") from exc
    except anthropic.RateLimitError as exc:
        raise AIUnavailable("Claude rate limit reached; try again in a minute.") from exc
    except anthropic.APIStatusError as exc:
        raise AIUnavailable(f"Claude API error ({exc.status_code}).") from exc
    except anthropic.APIConnectionError as exc:
        raise AIUnavailable("Could not reach Claude (offline?).") from exc
    except anthropic.AnthropicError as exc:
        raise AIUnavailable(f"Claude is not configured: {exc}") from exc
    except TypeError as exc:
        # The SDK raises TypeError when no credential source resolves.
        if "authentication" in str(exc).lower():
            _last_auth_error = _NO_CREDENTIALS
            raise AIUnavailable(_NO_CREDENTIALS + ".") from exc
        raise
    _last_auth_error = None

    if response.stop_reason == "refusal":
        raise AIUnavailable("Claude declined this request.")
    if response.stop_reason == "max_tokens":
        raise AIUnavailable("Claude's answer was too long; try fewer sections.")
    text = next((b.text for b in response.content if getattr(b, "type", None) == "text"), None)
    if not text:
        raise AIUnavailable("Claude returned an empty answer.")
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise AIUnavailable("Claude returned malformed JSON.") from exc
    if not isinstance(data, dict):
        raise AIUnavailable("Claude returned an unexpected shape.")
    return data


# ---------------------------------------------------------------- outlines

_OUTLINE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "subtitle": {"type": "string"},
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "heading": {"type": "string"},
                    "paragraph": {"type": "string"},
                    "bullets": {"type": "array", "items": {"type": "string"}},
                    "speaker_notes": {"type": "string"},
                },
                "required": ["heading", "paragraph", "bullets", "speaker_notes"],
                "additionalProperties": False,
            },
        },
        "references": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["title", "subtitle", "sections", "references"],
    "additionalProperties": False,
}

_OUTLINE_SYSTEM = """You write content for college students' assignments: slide decks, reports and handouts.
Write accurate, well-structured, original content in clear English. Facts must be correct; if you are unsure of a specific number or date, describe it qualitatively instead of inventing it.
Use the student's context as the primary source: keep their facts, terminology and structure, and fill gaps with standard textbook knowledge.
For each section:
- heading: short (2-7 words), no numbering.
- paragraph: 80-160 words of flowing prose (used in Word/PDF documents).
- bullets: 3-6 concise points, each under 20 words, no trailing full stop (used on slides).
- speaker_notes: 2-4 sentences the student can say while presenting the slide.
The first section introduces the topic and the last section concludes it.
references: real, well-known textbooks, standards or websites relevant to the topic (author, title, year where known); return an empty list if references were not requested."""


def _clip(value: Any, limit: int) -> str:
    text = str(value or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _sanitize_outline(data: dict[str, Any], fallback_title: str) -> Outline:
    """Clamp Claude's answer to the limits the renderers expect, then validate."""
    sections = []
    for raw in data.get("sections") or []:
        if not isinstance(raw, dict):
            continue
        heading = _clip(raw.get("heading"), 200)
        if not heading:
            continue
        bullets = [_clip(b, 300) for b in (raw.get("bullets") or []) if str(b or "").strip()][:12]
        sections.append(
            {
                "heading": heading,
                "paragraph": _clip(raw.get("paragraph"), 6000),
                "bullets": bullets,
                "speaker_notes": _clip(raw.get("speaker_notes"), 6000),
            }
        )
    cleaned = {
        "title": _clip(data.get("title"), 200) or _clip(fallback_title, 200),
        "subtitle": _clip(data.get("subtitle"), 300),
        "sections": sections[:40],
        "references": [_clip(r, 400) for r in (data.get("references") or []) if str(r or "").strip()][:30],
    }
    try:
        return Outline.model_validate(cleaned)
    except ValidationError as exc:
        raise AIUnavailable("Claude's outline was incomplete.") from exc


def _outline_prompt(req: OutlineRequest) -> str:
    kind = {
        "pptx": "a PowerPoint presentation (one section per slide)",
        "docx": "a Word report",
        "pdf": "a PDF report",
    }[req.format]
    parts = [
        f"Create the content for {kind}.",
        f"Topic: {req.topic}",
        f"Number of sections: exactly {req.sections}",
        f"Tone: {req.tone}",
    ]
    if req.audience:
        parts.append(f"Audience: {req.audience}")
    parts.append("Include references." if req.include_references else "Do not include references.")
    if req.context:
        parts.append("Student's context and notes (between the tags):\n<context>\n" + req.context + "\n</context>")
    return "\n".join(parts)


def _call_json_safe(system: str, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
    try:
        return _call_json(system, prompt, schema)
    except AIUnavailable:
        raise
    except Exception as exc:  # unexpected SDK/runtime error: degrade to offline, never 500
        log.exception("Unexpected error calling Claude")
        raise AIUnavailable("Unexpected error talking to Claude.") from exc


def generate_outline(req: OutlineRequest) -> OutlineResponse:
    try:
        data = _call_json_safe(_OUTLINE_SYSTEM, _outline_prompt(req), _OUTLINE_SCHEMA)
        outline = _sanitize_outline(data, req.topic)
        if not req.include_references:
            outline.references = []
        return OutlineResponse(outline=outline, source="ai")
    except AIUnavailable as exc:
        log.warning("Outline falling back to offline mode: %s", exc)
        return OutlineResponse(
            outline=offline.build_outline(req),
            source="offline",
            warning=f"{exc} Used the offline generator instead.",
        )


# -------------------------------------------------------------- flashcards

_CARDS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "cards": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"question": {"type": "string"}, "answer": {"type": "string"}},
                "required": ["question", "answer"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["cards"],
    "additionalProperties": False,
}

_CARDS_SYSTEM = """You turn a student's study notes into revision flashcards.
Each card tests one fact or concept that appears in the notes. Questions are specific and unambiguous; answers are short (one or two sentences) and correct according to the notes."""


def generate_flashcards(text: str, count: int) -> FlashcardResponse:
    try:
        data = _call_json_safe(
            _CARDS_SYSTEM,
            f"Write exactly {count} flashcards from these notes:\n<notes>\n{text}\n</notes>",
            _CARDS_SCHEMA,
        )
        cards: list[Flashcard] = []
        for raw in data.get("cards") or []:
            if not isinstance(raw, dict):
                continue
            q, a = _clip(raw.get("question"), 500), _clip(raw.get("answer"), 1500)
            if q and a:
                cards.append(Flashcard(question=q, answer=a))
        if not cards:
            raise AIUnavailable("Claude returned no flashcards.")
        return FlashcardResponse(cards=cards[:count], source="ai")
    except AIUnavailable as exc:
        log.warning("Flashcards falling back to offline mode: %s", exc)
        return FlashcardResponse(
            cards=offline.build_flashcards(text, count),
            source="offline",
            warning=f"{exc} Used the offline generator instead.",
        )


def safe_filename(title: str, ext: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-")[:60] or "document"
    return f"{slug}.{ext}"
