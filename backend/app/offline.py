"""Deterministic generators used when Claude is unavailable (no credentials, no
internet, or an API error). They never call the network, so a document can
always be produced."""

from __future__ import annotations

import re

from .schemas import Flashcard, Outline, OutlineRequest, Section

_GENERIC_HEADINGS = [
    "Introduction",
    "Background",
    "Key Concepts",
    "How It Works",
    "Important Details",
    "Applications",
    "Advantages",
    "Limitations and Challenges",
    "Case Study / Example",
    "Comparison",
    "Current Trends",
    "Future Scope",
    "Best Practices",
    "Summary of Findings",
    "Discussion",
    "Recommendations",
    "Key Takeaways",
    "Real-World Impact",
    "Open Questions",
]

_PROMPTS = {
    "Introduction": "Define {t} and explain why it matters.",
    "Background": "Briefly describe the history and origin of {t}.",
    "Key Concepts": "List the core ideas and terminology of {t}.",
    "How It Works": "Explain the working principle of {t} step by step.",
    "Applications": "Give real-world uses of {t}.",
    "Advantages": "Highlight the main benefits of {t}.",
    "Limitations and Challenges": "Discuss the drawbacks and open problems of {t}.",
    "Future Scope": "Describe where {t} is heading next.",
    "Conclusion": "Summarise the key points about {t}.",
}

_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")
_BULLET_PREFIX = re.compile(r"^\s*(?:[-*•●▪>]+|\d+[.)]|[a-zA-Z][.)])\s+")
_MD_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$")


def _clip(text: str, limit: int) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0]
    return (cut or text[: limit - 1]) + "…"


def _sentences(text: str) -> list[str]:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return []
    return [s.strip() for s in _SENTENCE_SPLIT.split(text) if s.strip()]


def _is_heading(line: str) -> str | None:
    m = _MD_HEADING.match(line)
    if m:
        return m.group(1).strip()
    stripped = line.strip()
    if (
        stripped.endswith(":")
        and 2 <= len(stripped) <= 80
        and not _BULLET_PREFIX.match(stripped)
        and stripped.count(" ") <= 9
    ):
        return stripped[:-1].strip()
    return None


def _structured_sections(context: str) -> list[Section]:
    """Use headings the student already wrote (markdown `#` or `Heading:` lines)."""
    sections: list[tuple[str, list[str]]] = []
    for raw in context.splitlines():
        if not raw.strip():
            continue
        heading = _is_heading(raw)
        if heading:
            sections.append((heading, []))
        elif sections:
            sections[-1][1].append(raw)
    result: list[Section] = []
    for heading, lines in sections:
        bullets: list[str] = []
        prose: list[str] = []
        for line in lines:
            if _BULLET_PREFIX.match(line):
                bullets.append(_clip(_BULLET_PREFIX.sub("", line), 220))
            else:
                prose.append(line.strip())
        paragraph = " ".join(prose)
        if not bullets:
            bullets = [_clip(s, 220) for s in _sentences(paragraph)[:6]]
        result.append(
            Section(
                heading=_clip(heading, 200),
                paragraph=_clip(paragraph, 6000),
                bullets=[b for b in bullets if b][:12],
            )
        )
    return result


def _pick_headings(n: int) -> list[str]:
    body = _GENERIC_HEADINGS[1 : n - 1] if n > 2 else []
    return ["Introduction", *body, "Conclusion"][:n]


def build_outline(req: OutlineRequest) -> Outline:
    topic = req.topic.strip()
    context = req.context.strip()

    sections = _structured_sections(context) if context else []
    if len(sections) >= 2:
        sections = sections[:20]
    else:
        headings = _pick_headings(req.sections)
        sentences = _sentences(context)
        sections = []
        if sentences:
            n = len(headings)
            bounds = [len(sentences) * i // n for i in range(n + 1)]  # spread evenly
            for i, heading in enumerate(headings):
                chunk = sentences[bounds[i] : bounds[i + 1]]
                if not chunk:
                    chunk = [_PROMPTS.get(heading, "Add notes about {t} here.").format(t=topic)]
                sections.append(
                    Section(
                        heading=heading,
                        paragraph=_clip(" ".join(chunk), 6000),
                        bullets=[_clip(s, 220) for s in chunk[:6]],
                    )
                )
        else:
            for heading in headings:
                prompt = _PROMPTS.get(heading, "Explain the " + heading.lower() + " of {t}.")
                sections.append(
                    Section(
                        heading=heading,
                        paragraph=prompt.format(t=topic),
                        bullets=[prompt.format(t=topic)],
                    )
                )

    subtitle = {
        "academic": "An academic overview",
        "simple": "Explained simply",
        "professional": "A professional briefing",
        "creative": "A fresh perspective",
    }[req.tone]
    if req.audience:
        subtitle += f" for {req.audience}"
    return Outline(title=_clip(topic, 200), subtitle=_clip(subtitle, 300), sections=sections)


_DEFINITION = re.compile(
    r"^(?P<term>[A-Z][\w\s\-()/]{1,60}?)\s+(?:is|are|refers to|means|was|were)\s+(?P<def>.{8,})$"
)


def build_flashcards(text: str, count: int) -> list[Flashcard]:
    cards: list[Flashcard] = []
    seen: set[str] = set()

    # 1) "Term: definition" lines and "X is Y" sentences.
    candidates: list[str] = []
    for line in text.splitlines():
        line = _BULLET_PREFIX.sub("", line).strip()
        if not line:
            continue
        if ":" in line and not line.endswith(":"):
            term, _, definition = line.partition(":")
            if 1 <= len(term.split()) <= 8 and len(definition.strip()) >= 3:
                key = term.strip().lower()
                if key not in seen:
                    seen.add(key)
                    cards.append(
                        Flashcard(
                            question=_clip(f"What is {term.strip()}?", 500),
                            answer=_clip(definition, 1500),
                        )
                    )
                continue
        candidates.extend(_sentences(line))

    for sentence in candidates:
        if len(cards) >= count:
            break
        m = _DEFINITION.match(sentence.rstrip("."))
        if m:
            term = m.group("term").strip()
            if term.lower() not in seen:
                seen.add(term.lower())
                cards.append(
                    Flashcard(
                        question=_clip(f"What is {term}?", 500),
                        answer=_clip(sentence, 1500),
                    )
                )

    # 2) Fill the rest with cloze (fill-in-the-blank) cards on the longest word.
    for sentence in candidates:
        if len(cards) >= count:
            break
        words = re.findall(r"[A-Za-z][A-Za-z\-]{4,}", sentence)
        if len(sentence) < 25 or not words:
            continue
        target = max(words, key=len)
        if sentence.lower() in seen:
            continue
        seen.add(sentence.lower())
        blanked = re.sub(rf"\b{re.escape(target)}\b", "_____", sentence, count=1)
        cards.append(
            Flashcard(
                question=_clip(f"Fill in the blank: {blanked}", 500),
                answer=_clip(target, 1500),
            )
        )

    if not cards:
        cards.append(
            Flashcard(
                question="Summarise this note in your own words.",
                answer=_clip(text, 1500),
            )
        )
    return cards[:count]
