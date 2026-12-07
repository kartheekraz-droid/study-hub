"""Study Hub API: AI document generation (PPTX / DOCX / PDF) and flashcards.

Run:  uvicorn app.main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
# An empty key would shadow an `ant auth login` profile; treat blank as unset.
for _var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
    if not os.environ.get(_var, "x").strip():
        os.environ.pop(_var, None)

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, Response  # noqa: E402

from . import ai, render  # noqa: E402
from .schemas import (  # noqa: E402
    FlashcardRequest,
    FlashcardResponse,
    GenerateRequest,
    OutlineRequest,
    OutlineResponse,
    RenderRequest,
)

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger("study_hub")

app = FastAPI(title="Study Hub API", version="1.0.0")

_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Outline-Source", "X-Outline-Warning"],
)


def _file_response(data: bytes, fmt: str, title: str, extra: dict[str, str] | None = None) -> Response:
    filename = ai.safe_filename(title, fmt)
    headers = {
        "Content-Disposition": f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}",
        **(extra or {}),
    }
    return Response(content=data, media_type=render.MIME[fmt], headers=headers)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "ai": ai.ai_status()}


@app.post("/api/outline", response_model=OutlineResponse)
def outline(req: OutlineRequest) -> OutlineResponse:
    return ai.generate_outline(req)


@app.post("/api/render")
def render_document(req: RenderRequest) -> Response:
    try:
        data = render.render(req.format, req.outline, req.meta)
    except Exception as exc:  # renderer bugs should surface as a clean 500
        log.exception("Render failed")
        raise HTTPException(status_code=500, detail=f"Could not build the {req.format.upper()} file: {exc}") from exc
    return _file_response(data, req.format, req.outline.title)


@app.post("/api/generate")
def generate(req: GenerateRequest) -> Response:
    """One call: context in, file out (handy for scripts and curl)."""
    result = ai.generate_outline(req)
    try:
        data = render.render(req.format, result.outline, req.meta)
    except Exception as exc:
        log.exception("Render failed")
        raise HTTPException(status_code=500, detail=f"Could not build the {req.format.upper()} file: {exc}") from exc
    extra = {"X-Outline-Source": result.source}
    if result.warning:
        # Header values must be latin-1; keep the warning ASCII.
        extra["X-Outline-Warning"] = result.warning.encode("ascii", "replace").decode()[:300]
    return _file_response(data, req.format, result.outline.title, extra)


@app.post("/api/flashcards", response_model=FlashcardResponse)
def flashcards(req: FlashcardRequest) -> FlashcardResponse:
    return ai.generate_flashcards(req.text, req.count)


# Serve the built React app (frontend/dist) so one port works from phone and laptop.
_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _DIST.is_dir():

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (_DIST / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(_DIST.resolve()):
            return FileResponse(candidate)
        return FileResponse(_DIST / "index.html")
