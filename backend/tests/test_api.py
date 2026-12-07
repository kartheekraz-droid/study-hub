import io
import os

os.environ["AI_DISABLED"] = "1"  # tests never call the real API

import pytest
from docx import Document
from fastapi.testclient import TestClient
from pptx import Presentation
from pypdf import PdfReader

from app import ai, offline
from app.main import app
from app.schemas import OutlineRequest

client = TestClient(app)

CONTEXT = """Photosynthesis is the process plants use to turn light into chemical energy.
It happens in the chloroplasts. Chlorophyll absorbs mostly red and blue light.
The light reactions produce ATP and NADPH. The Calvin cycle fixes carbon dioxide into sugar.
Factors such as light intensity, CO2 level and temperature affect the rate."""


def _outline(**kw):
    body = {"topic": "Photosynthesis", "context": CONTEXT, "sections": 6, **kw}
    r = client.post("/api/outline", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.json()["ai"]["enabled"] is False


def test_outline_offline_uses_context():
    data = _outline()
    assert data["source"] == "offline"
    assert data["warning"]
    o = data["outline"]
    assert o["title"] == "Photosynthesis"
    assert len(o["sections"]) == 6
    assert o["sections"][0]["heading"] == "Introduction"
    assert o["sections"][-1]["heading"] == "Conclusion"
    text = " ".join(" ".join(s["bullets"]) for s in o["sections"])
    assert "Calvin cycle" in text


@pytest.mark.parametrize("n", [3, 4, 10, 20])
def test_outline_section_counts_without_context(n):
    o = _outline(context="", sections=n)["outline"]
    assert len(o["sections"]) == n
    assert all(s["bullets"] for s in o["sections"])


def test_outline_respects_student_headings():
    ctx = "# Causes\n- Pollution\n- Deforestation\n\n# Effects\nSea levels rise. Weather is extreme.\n\nSolutions:\n1. Renewables\n2. Policy"
    o = _outline(context=ctx)["outline"]
    assert [s["heading"] for s in o["sections"]] == ["Causes", "Effects", "Solutions"]
    assert o["sections"][0]["bullets"] == ["Pollution", "Deforestation"]
    assert o["sections"][2]["bullets"] == ["Renewables", "Policy"]


@pytest.mark.parametrize(
    "body",
    [
        {"topic": ""},
        {"topic": "   "},
        {"topic": "x", "sections": 2},
        {"topic": "x", "sections": 21},
        {"topic": "x", "format": "xlsx"},
        {"topic": "x" * 301},
        {"topic": "x", "context": "y" * 30001},
    ],
)
def test_outline_validation(body):
    assert client.post("/api/outline", json=body).status_code == 422


def _render(fmt, outline, theme="indigo"):
    meta = {"author": "Karthik", "course": "CS101", "institution": "My College", "theme": theme}
    r = client.post("/api/render", json={"format": fmt, "outline": outline, "meta": meta})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith(
        {"pptx": "application/vnd.openxmlformats-officedocument.presentationml",
         "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml",
         "pdf": "application/pdf"}[fmt]
    )
    assert f'.{fmt}"' in r.headers["content-disposition"]
    return r.content


@pytest.mark.parametrize("theme", ["indigo", "emerald", "rose", "slate", "amber"])
def test_render_pptx(theme):
    outline = _outline()["outline"]
    outline["references"] = ["Campbell Biology, 12th ed."]
    prs = Presentation(io.BytesIO(_render("pptx", outline, theme)))
    texts = [sh.text_frame.text for s in prs.slides for sh in s.shapes if sh.has_text_frame]
    joined = "\n".join(texts)
    assert "Photosynthesis" in joined and "Agenda" in joined and "References" in joined
    # title + agenda + 6 sections + references + thank you
    assert len(prs.slides) == 10


def test_render_docx():
    outline = _outline()["outline"]
    outline["references"] = ["Ref A", "Ref B"]
    doc = Document(io.BytesIO(_render("docx", outline)))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "Photosynthesis" in text and "Submitted by: " in text and "References" in text
    assert "1. Introduction" in text


def test_render_pdf():
    data = _render("pdf", _outline()["outline"])
    assert data.startswith(b"%PDF")
    reader = PdfReader(io.BytesIO(data))
    text = "\n".join(p.extract_text() for p in reader.pages)
    assert "Photosynthesis" in text and "Conclusion" in text


TRICKY = {
    "title": "R&D <script>alert(1)</script> & \"quotes\" 'apos' 100% — café",
    "subtitle": "a < b > c & d",
    "sections": [
        {"heading": "Tags <b>not</b> bold", "paragraph": "x < y & y > z\nnew line", "bullets": ["<i>a</i>", "&amp;"]},
        {"heading": "Long", "paragraph": "word " * 1000, "bullets": ["b" * 300] * 12},
        {"heading": "Empty body"},
    ],
    "references": [],
}


@pytest.mark.parametrize("fmt", ["pptx", "docx", "pdf"])
def test_render_tricky_text(fmt):
    data = _render(fmt, TRICKY)
    assert len(data) > 1000


@pytest.mark.parametrize("fmt", ["pptx", "docx", "pdf"])
def test_render_unicode(fmt):
    outline = {
        "title": "తెలుగు हिन्दी 中文 emoji \U0001F680",
        "sections": [{"heading": "Θεωρία", "bullets": ["∑ ∞ π"]}],
    }
    assert len(_render(fmt, outline)) > 500


def test_content_disposition_is_safe():
    r = client.post("/api/render", json={"format": "pdf", "outline": {"title": "../../etc/passwd ü", "sections": [{"heading": "a"}]}})
    assert r.status_code == 200
    assert 'filename="etc-passwd.pdf"' in r.headers["content-disposition"]


def test_render_validation():
    assert client.post("/api/render", json={"format": "pdf", "outline": {"title": "x", "sections": []}}).status_code == 422
    assert client.post("/api/render", json={"format": "pdf", "outline": {"title": "x", "sections": [{"heading": "a"}]}, "meta": {"theme": "neon"}}).status_code == 422


@pytest.mark.parametrize("fmt", ["pptx", "docx", "pdf"])
def test_generate_one_shot(fmt):
    r = client.post("/api/generate", json={"topic": "Cloud Computing", "context": "", "format": fmt})
    assert r.status_code == 200
    assert r.headers["x-outline-source"] == "offline"
    assert r.headers["content-disposition"].count("Cloud-Computing") >= 1


def test_flashcards_offline():
    text = "Mitochondria: the powerhouse of the cell\nOsmosis is the movement of water across a membrane.\n" + CONTEXT
    r = client.post("/api/flashcards", json={"text": text, "count": 5})
    assert r.status_code == 200
    data = r.json()
    assert data["source"] == "offline"
    assert len(data["cards"]) == 5
    assert data["cards"][0]["question"] == "What is Mitochondria?"
    assert any("Osmosis" in c["question"] for c in data["cards"])


def test_flashcards_tiny_text():
    cards = offline.build_flashcards("hi", 5)
    assert len(cards) == 1


def test_flashcards_validation():
    assert client.post("/api/flashcards", json={"text": "", "count": 5}).status_code == 422
    assert client.post("/api/flashcards", json={"text": "a", "count": 100}).status_code == 422


# ------------------------------------------------- AI path with a fake Claude


def test_ai_outline_sanitized(monkeypatch):
    fake = {
        "title": "  ",
        "subtitle": "s" * 500,
        "sections": [
            {"heading": "Intro", "paragraph": "p", "bullets": ["a", "", "b"] + ["x"] * 20, "speaker_notes": "n"},
            {"heading": "", "paragraph": "dropped", "bullets": [], "speaker_notes": ""},
            "garbage",
        ],
        "references": ["R1", ""],
    }
    monkeypatch.setattr(ai, "_call_json", lambda *a, **k: fake)
    res = ai.generate_outline(OutlineRequest(topic="Topic X"))
    assert res.source == "ai" and res.warning is None
    assert res.outline.title == "Topic X"
    assert len(res.outline.subtitle) == 300
    assert len(res.outline.sections) == 1
    assert len(res.outline.sections[0].bullets) == 12
    assert res.outline.references == ["R1"]


def test_ai_outline_drops_references_when_not_requested(monkeypatch):
    fake = {"title": "T", "subtitle": "", "sections": [{"heading": "H", "paragraph": "", "bullets": ["b"], "speaker_notes": ""}], "references": ["R"]}
    monkeypatch.setattr(ai, "_call_json", lambda *a, **k: fake)
    assert ai.generate_outline(OutlineRequest(topic="T", include_references=False)).outline.references == []


def test_ai_empty_sections_fall_back(monkeypatch):
    monkeypatch.setattr(ai, "_call_json", lambda *a, **k: {"title": "T", "sections": []})
    res = ai.generate_outline(OutlineRequest(topic="T", sections=5))
    assert res.source == "offline" and len(res.outline.sections) == 5


def test_ai_error_falls_back(monkeypatch):
    def boom(*a, **k):
        raise ai.AIUnavailable("Could not reach Claude (offline?).")

    monkeypatch.setattr(ai, "_call_json", boom)
    res = ai.generate_flashcards("Osmosis is the movement of water across a membrane.", 3)
    assert res.source == "offline" and "offline" in res.warning


def test_ai_flashcards(monkeypatch):
    monkeypatch.setattr(ai, "_call_json", lambda *a, **k: {"cards": [{"question": "Q", "answer": "A"}, {"question": "", "answer": "x"}]})
    res = ai.generate_flashcards("notes", 3)
    assert res.source == "ai" and [c.question for c in res.cards] == ["Q"]


class _Block:
    def __init__(self, text):
        self.type, self.text = "text", text


class _Resp:
    def __init__(self, stop, text):
        self.stop_reason, self.content = stop, [_Block(text)]


@pytest.mark.parametrize(
    "stop,text,msg",
    [("refusal", "{}", "declined"), ("max_tokens", "{", "too long"), ("end_turn", "not json", "malformed"), ("end_turn", "[1]", "unexpected")],
)
def test_call_json_bad_responses(monkeypatch, stop, text, msg):
    class FakeMessages:
        def create(self, **kw):
            assert kw["model"] == ai.MODEL
            assert kw["output_config"]["format"]["type"] == "json_schema"
            assert "temperature" not in kw
            return _Resp(stop, text)

    class FakeClient:
        class beta:
            messages = FakeMessages()

    monkeypatch.setenv("AI_DISABLED", "0")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(ai, "_get_client", lambda: FakeClient())
    with pytest.raises(ai.AIUnavailable, match=msg):
        ai._call_json("s", "p", {})


def test_spa_does_not_shadow_api():
    assert client.get("/api/nope").status_code == 404


def test_offline_spreads_sentences_across_all_sections():
    ctx = " ".join(f"Sentence number {i} is here." for i in range(8))
    o = offline.build_outline(OutlineRequest(topic="T", context=ctx, sections=6))
    assert all("Sentence number" in s.paragraph for s in o.sections)


def test_docx_does_not_repeat_paragraph_as_bullets():
    outline = {"title": "T", "sections": [{"heading": "H", "paragraph": "One fact. Two fact.", "bullets": ["One fact.", "Two fact"]},
                                          {"heading": "H2", "paragraph": "Prose.", "bullets": ["Different point"]}]}
    doc = Document(io.BytesIO(_render("docx", outline)))
    texts = [p.text for p in doc.paragraphs]
    assert texts.count("One fact.") == 0 and "Different point" in texts


def _no_creds(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_DISABLED", "0")
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "ANTHROPIC_FEDERATION_RULE_ID"):
        monkeypatch.delenv(var, raising=False)


def test_no_credentials_reports_honestly_and_falls_back(monkeypatch, tmp_path):
    _no_creds(monkeypatch, tmp_path)
    health = client.get("/api/health").json()["ai"]
    assert health["enabled"] is False and "ant auth login" in health["reason"]
    r = client.post("/api/outline", json={"topic": "Test", "sections": 3})
    assert r.status_code == 200 and r.json()["source"] == "offline"
    assert "credentials" in r.json()["warning"]


def test_sdk_auth_typeerror_falls_back(monkeypatch, tmp_path):
    # Credentials *look* present (a profile dir exists) but the SDK can't resolve them.
    _no_creds(monkeypatch, tmp_path)
    (tmp_path / "anthropic").mkdir()
    (tmp_path / "anthropic" / "x").write_text("{}")
    monkeypatch.setattr(ai, "_last_auth_error", None)

    class FakeMessages:
        def create(self, **kw):
            raise TypeError('"Could not resolve authentication method. Expected one of api_key"')

    class FakeClient:
        class beta:
            messages = FakeMessages()

    monkeypatch.setattr(ai, "_get_client", lambda: FakeClient())
    r = client.post("/api/flashcards", json={"text": "Osmosis is the movement of water.", "count": 3})
    assert r.status_code == 200 and r.json()["source"] == "offline"
    assert client.get("/api/health").json()["ai"]["enabled"] is False


def test_unexpected_ai_error_never_500s(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("kaboom")

    monkeypatch.setattr(ai, "_call_json", boom)
    r = client.post("/api/outline", json={"topic": "T", "sections": 3})
    assert r.status_code == 200 and r.json()["source"] == "offline"
