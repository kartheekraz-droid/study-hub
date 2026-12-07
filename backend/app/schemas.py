"""Request / response models shared by the API, the AI layer and the renderers."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Format = Literal["pptx", "docx", "pdf"]
Tone = Literal["academic", "simple", "professional", "creative"]
Theme = Literal["indigo", "emerald", "rose", "slate", "amber"]
Source = Literal["ai", "offline"]


class _Base(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)


class Section(_Base):
    heading: str = Field(min_length=1, max_length=200)
    paragraph: str = Field(default="", max_length=6000)
    bullets: list[str] = Field(default_factory=list, max_length=12)
    speaker_notes: str = Field(default="", max_length=6000)


class Outline(_Base):
    title: str = Field(min_length=1, max_length=200)
    subtitle: str = Field(default="", max_length=300)
    sections: list[Section] = Field(min_length=1, max_length=40)
    references: list[str] = Field(default_factory=list, max_length=30)


class DocMeta(_Base):
    author: str = Field(default="", max_length=120)
    course: str = Field(default="", max_length=120)
    institution: str = Field(default="", max_length=160)
    theme: Theme = "indigo"


class OutlineRequest(_Base):
    topic: str = Field(min_length=1, max_length=300)
    context: str = Field(default="", max_length=30000)
    format: Format = "pptx"
    sections: int = Field(default=8, ge=3, le=20)
    tone: Tone = "academic"
    audience: str = Field(default="", max_length=200)
    include_references: bool = True


class OutlineResponse(BaseModel):
    outline: Outline
    source: Source
    warning: str | None = None


class RenderRequest(_Base):
    format: Format
    outline: Outline
    meta: DocMeta = Field(default_factory=DocMeta)


class GenerateRequest(OutlineRequest):
    meta: DocMeta = Field(default_factory=DocMeta)


class FlashcardRequest(_Base):
    text: str = Field(min_length=1, max_length=30000)
    count: int = Field(default=10, ge=3, le=30)


class Flashcard(_Base):
    question: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=1500)


class FlashcardResponse(BaseModel):
    cards: list[Flashcard]
    source: Source
    warning: str | None = None
