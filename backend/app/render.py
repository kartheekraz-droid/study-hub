"""Turn an Outline into .pptx, .docx or .pdf bytes."""

from __future__ import annotations

import io
import os
from datetime import date
from xml.sax.saxutils import escape

from .offline import _sentences
from .schemas import DocMeta, Format, Outline, Section

THEMES: dict[str, tuple[str, str, str]] = {
    # primary, dark, light tint
    "indigo": ("4F46E5", "1E1B4B", "EEF2FF"),
    "emerald": ("059669", "064E3B", "ECFDF5"),
    "rose": ("E11D48", "4C0519", "FFF1F2"),
    "slate": ("334155", "0F172A", "F1F5F9"),
    "amber": ("D97706", "451A03", "FFFBEB"),
}

MIME = {
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
}


def _meta_line(meta: DocMeta) -> str:
    parts = [p for p in (meta.author, meta.course, meta.institution) if p]
    parts.append(date.today().strftime("%d %B %Y"))
    return "  \u2022  ".join(parts)


def _extra_bullets(section: Section) -> list[str]:
    """Bullets for prose documents; dropped when they only repeat the paragraph."""
    para = " ".join(section.paragraph.split())
    if para and all(" ".join(b.split()).rstrip(".\u2026") in para for b in section.bullets):
        return []
    return section.bullets


def _section_points(section: Section) -> list[str]:
    if section.bullets:
        return section.bullets
    points = _sentences(section.paragraph)[:6]
    return points or ([section.paragraph] if section.paragraph else [])


# ------------------------------------------------------------------- PPTX

def render_pptx(outline: Outline, meta: DocMeta) -> bytes:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.util import Inches, Pt

    primary, dark, light = (RGBColor.from_string(c) for c in THEMES[meta.theme])
    white = RGBColor(0xFF, 0xFF, 0xFF)
    body_color = RGBColor(0x1F, 0x29, 0x37)
    muted = RGBColor(0x6B, 0x72, 0x80)

    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    W, H = prs.slide_width, prs.slide_height
    blank = prs.slide_layouts[6]
    counter = {"n": 0}

    def fill_bg(slide, color):
        bg = slide.background.fill
        bg.solid()
        bg.fore_color.rgb = color

    def rect(slide, x, y, w, h, color):
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
        shape.fill.solid()
        shape.fill.fore_color.rgb = color
        shape.line.fill.background()
        shape.shadow.inherit = False
        return shape

    def text(slide, x, y, w, h, value, size, color, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
        box = slide.shapes.add_textbox(x, y, w, h)
        tf = box.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = anchor
        p = tf.paragraphs[0]
        p.alignment = align
        run = p.add_run()
        run.text = value
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color
        run.font.name = "Calibri"
        return box

    def footer(slide):
        counter["n"] += 1
        text(slide, W - Inches(1.6), H - Inches(0.55), Inches(1.2), Inches(0.4), str(counter["n"]), 11, muted, align=PP_ALIGN.RIGHT)
        if meta.course or meta.author:
            text(slide, Inches(0.6), H - Inches(0.55), Inches(8), Inches(0.4), meta.course or meta.author, 11, muted)

    def notes(slide, value):
        if value:
            slide.notes_slide.notes_text_frame.text = value

    # Title slide
    s = prs.slides.add_slide(blank)
    counter["n"] += 1
    fill_bg(s, dark)
    rect(s, Inches(0.8), Inches(2.3), Inches(1.4), Inches(0.12), primary)
    text(s, Inches(0.8), Inches(2.6), W - Inches(1.6), Inches(1.9), outline.title, 44, white, bold=True, anchor=MSO_ANCHOR.TOP)
    if outline.subtitle:
        text(s, Inches(0.8), Inches(4.5), W - Inches(1.6), Inches(0.8), outline.subtitle, 22, light)
    text(s, Inches(0.8), H - Inches(1.3), W - Inches(1.6), Inches(0.6), _meta_line(meta), 14, light)

    # Agenda
    if len(outline.sections) >= 3:
        s = prs.slides.add_slide(blank)
        rect(s, 0, 0, Inches(0.25), H, primary)
        text(s, Inches(0.8), Inches(0.5), W - Inches(1.6), Inches(1), "Agenda", 34, dark, bold=True)
        headings = [sec.heading for sec in outline.sections]
        cols = 2 if len(headings) > 7 else 1
        per_col = -(-len(headings) // cols)
        col_w = (W - Inches(1.6)) // cols
        for c in range(cols):
            chunk = headings[c * per_col : (c + 1) * per_col]
            box = s.shapes.add_textbox(Inches(0.8) + col_w * c, Inches(1.7), col_w - Inches(0.2), H - Inches(2.6))
            tf = box.text_frame
            tf.word_wrap = True
            for i, heading in enumerate(chunk):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.space_after = Pt(10)
                num = p.add_run()
                num.text = f"{c * per_col + i + 1:02d}   "
                num.font.size, num.font.bold, num.font.color.rgb = Pt(20), True, primary
                run = p.add_run()
                run.text = heading
                run.font.size, run.font.color.rgb = Pt(20), body_color
        footer(s)

    # Content slides (max 6 bullets per slide)
    for sec in outline.sections:
        points = _section_points(sec)
        chunks = [points[i : i + 6] for i in range(0, len(points), 6)] or [[]]
        for idx, chunk in enumerate(chunks):
            s = prs.slides.add_slide(blank)
            rect(s, 0, 0, W, Inches(1.35), light)
            rect(s, 0, 0, Inches(0.25), Inches(1.35), primary)
            title = sec.heading + (" (cont.)" if idx else "")
            text(s, Inches(0.7), Inches(0.2), W - Inches(1.4), Inches(1), title, 32, dark, bold=True, anchor=MSO_ANCHOR.MIDDLE)
            total = sum(len(p) for p in chunk)
            size = 24 if total < 250 else 20 if total < 450 else 18 if total < 650 else 16
            box = s.shapes.add_textbox(Inches(0.9), Inches(1.75), W - Inches(1.8), H - Inches(2.6))
            tf = box.text_frame
            tf.word_wrap = True
            for i, point in enumerate(chunk):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.space_after = Pt(14)
                dot = p.add_run()
                dot.text = "\u25A0  "
                dot.font.size, dot.font.color.rgb = Pt(size - 6), primary
                run = p.add_run()
                run.text = point
                run.font.size, run.font.color.rgb, run.font.name = Pt(size), body_color, "Calibri"
            notes(s, "\n\n".join(x for x in (sec.speaker_notes, sec.paragraph) if x))
            footer(s)

    # References
    if outline.references:
        for start in range(0, len(outline.references), 8):
            s = prs.slides.add_slide(blank)
            rect(s, 0, 0, Inches(0.25), H, primary)
            text(s, Inches(0.8), Inches(0.5), W - Inches(1.6), Inches(1), "References", 34, dark, bold=True)
            box = s.shapes.add_textbox(Inches(0.8), Inches(1.6), W - Inches(1.6), H - Inches(2.4))
            tf = box.text_frame
            tf.word_wrap = True
            for i, ref in enumerate(outline.references[start : start + 8]):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.space_after = Pt(8)
                run = p.add_run()
                run.text = f"[{start + i + 1}]  {ref}"
                run.font.size, run.font.color.rgb = Pt(15), body_color
            footer(s)

    # Closing
    s = prs.slides.add_slide(blank)
    fill_bg(s, dark)
    text(s, 0, Inches(2.6), W, Inches(1.2), "Thank You", 54, white, bold=True, align=PP_ALIGN.CENTER)
    text(s, 0, Inches(3.9), W, Inches(0.8), "Questions?", 26, light, align=PP_ALIGN.CENTER)

    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


# ------------------------------------------------------------------- DOCX

def _add_page_number(paragraph) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    run = paragraph.add_run()
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if kind:
            el = OxmlElement("w:fldChar")
            el.set(qn("w:fldCharType"), kind)
        else:
            el = OxmlElement("w:instrText")
            el.set(qn("xml:space"), "preserve")
            el.text = text
        run._r.append(el)


def render_docx(outline: Outline, meta: DocMeta) -> bytes:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
    from docx.shared import Pt, RGBColor

    primary, dark, _ = (RGBColor.from_string(c) for c in THEMES[meta.theme])
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11.5)
    for name, color in (("Title", dark), ("Heading 1", primary), ("Heading 2", dark)):
        doc.styles[name].font.color.rgb = color

    # Cover page
    for _ in range(6):
        doc.add_paragraph()
    title = doc.add_paragraph(outline.title, style="Title")
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if outline.subtitle:
        sub = doc.add_paragraph()
        sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = sub.add_run(outline.subtitle)
        r.font.size, r.italic = Pt(15), True
    doc.add_paragraph()
    for label, value in (("Submitted by", meta.author), ("Course", meta.course), ("Institution", meta.institution)):
        if value:
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.add_run(f"{label}: ").bold = True
            p.add_run(value)
    p = doc.add_paragraph(date.today().strftime("%d %B %Y"))
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)

    # Contents
    doc.add_heading("Contents", level=1)
    for i, sec in enumerate(outline.sections, 1):
        doc.add_paragraph(f"{i}.  {sec.heading}")
    if outline.references:
        doc.add_paragraph(f"{len(outline.sections) + 1}.  References")
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)

    for i, sec in enumerate(outline.sections, 1):
        doc.add_heading(f"{i}. {sec.heading}", level=1)
        if sec.paragraph:
            para = doc.add_paragraph(sec.paragraph)
            para.paragraph_format.space_after = Pt(8)
        bullets = _extra_bullets(sec)
        if bullets:
            if sec.paragraph:
                doc.add_heading("Key points", level=2)
            for b in bullets:
                doc.add_paragraph(b, style="List Bullet")

    if outline.references:
        doc.add_heading("References", level=1)
        for ref in outline.references:
            doc.add_paragraph(ref, style="List Number")

    footer = doc.sections[0].footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _add_page_number(footer)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


# -------------------------------------------------------------------- PDF

_UNICODE_FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "C:/Windows/Fonts/arialuni.ttf",
]


def _pdf_fonts(outline: Outline, meta: DocMeta) -> tuple[str, str]:
    """Helvetica unless the text needs glyphs outside Latin-1."""
    blob = " ".join(
        [outline.title, outline.subtitle, meta.author, meta.course, meta.institution, *outline.references]
        + [" ".join([s.heading, s.paragraph, *s.bullets]) for s in outline.sections]
    )
    if all(ord(ch) < 256 for ch in blob):
        return "Helvetica", "Helvetica-Bold"
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    for path in _UNICODE_FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                if "StudyHubUnicode" not in pdfmetrics.getRegisteredFontNames():
                    pdfmetrics.registerFont(TTFont("StudyHubUnicode", path))
                return "StudyHubUnicode", "StudyHubUnicode"
            except Exception:  # unreadable or unsupported font file
                continue
    return "Helvetica", "Helvetica-Bold"


def render_pdf(outline: Outline, meta: DocMeta) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import cm
    from reportlab.platypus import ListFlowable, ListItem, PageBreak, Paragraph, SimpleDocTemplate, Spacer

    primary_hex, dark_hex, _ = THEMES[meta.theme]
    primary, dark = colors.HexColor("#" + primary_hex), colors.HexColor("#" + dark_hex)
    font, bold = _pdf_fonts(outline, meta)

    body = ParagraphStyle("body", fontName=font, fontSize=11, leading=16, spaceAfter=8)
    title_s = ParagraphStyle("title", fontName=bold, fontSize=28, leading=34, textColor=dark, alignment=TA_CENTER, spaceAfter=14)
    sub_s = ParagraphStyle("sub", fontName=font, fontSize=14, leading=18, textColor=primary, alignment=TA_CENTER, spaceAfter=24)
    meta_s = ParagraphStyle("meta", fontName=font, fontSize=11, leading=16, alignment=TA_CENTER, textColor=colors.HexColor("#4B5563"))
    h1 = ParagraphStyle("h1", fontName=bold, fontSize=17, leading=22, textColor=primary, spaceBefore=14, spaceAfter=8)
    bullet_s = ParagraphStyle("bullet", parent=body, spaceAfter=3)

    def P(value: str, style) -> Paragraph:
        return Paragraph(escape(value).replace("\n", "<br/>"), style)

    story: list = [Spacer(1, 6 * cm), P(outline.title, title_s)]
    if outline.subtitle:
        story.append(P(outline.subtitle, sub_s))
    for label, value in (("Submitted by", meta.author), ("Course", meta.course), ("Institution", meta.institution)):
        if value:
            story.append(P(f"{label}: {value}", meta_s))
    story += [P(date.today().strftime("%d %B %Y"), meta_s), PageBreak()]

    story.append(P("Contents", h1))
    for i, sec in enumerate(outline.sections, 1):
        story.append(P(f"{i}.  {sec.heading}", body))
    if outline.references:
        story.append(P(f"{len(outline.sections) + 1}.  References", body))
    story.append(PageBreak())

    for i, sec in enumerate(outline.sections, 1):
        story.append(P(f"{i}. {sec.heading}", h1))
        if sec.paragraph:
            story.append(P(sec.paragraph, body))
        bullets = _extra_bullets(sec)
        if bullets:
            story.append(
                ListFlowable(
                    [ListItem(P(b, bullet_s), leftIndent=12) for b in bullets],
                    bulletType="bullet",
                    bulletColor=primary,
                    leftIndent=14,
                )
            )
            story.append(Spacer(1, 6))

    if outline.references:
        story.append(P("References", h1))
        story.append(
            ListFlowable(
                [ListItem(P(r, bullet_s)) for r in outline.references],
                bulletType="1",
                bulletFontName=font,
            )
        )

    def page_number(canvas, doc_):
        canvas.saveState()
        canvas.setFont(font, 9)
        canvas.setFillColor(colors.HexColor("#6B7280"))
        canvas.drawCentredString(A4[0] / 2, 1.2 * cm, str(doc_.page))
        canvas.restoreState()

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=2.2 * cm,
        rightMargin=2.2 * cm,
        topMargin=2.2 * cm,
        bottomMargin=2.2 * cm,
        title=outline.title,
        author=meta.author or "Study Hub",
    )
    doc.build(story, onFirstPage=lambda c, d: None, onLaterPages=page_number)
    return buf.getvalue()


def render(fmt: Format, outline: Outline, meta: DocMeta) -> bytes:
    return {"pptx": render_pptx, "docx": render_docx, "pdf": render_pdf}[fmt](outline, meta)
