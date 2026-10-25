"""Bounded extraction with real page/slide, line or DOCX body positions."""

from io import BytesIO
from pathlib import Path
import re
import zipfile

MAX_BYTES = 10 * 1024 * 1024
MAX_CHUNKS = 300


class DocumentInvalid(ValueError):
    pass


def parse_document(filename, raw):
    suffix = Path(filename).suffix.lower()
    if not raw or len(raw) > MAX_BYTES:
        raise DocumentInvalid("文件不能为空，最大支持 10MB。")
    sections, warnings = [], []
    try:
        if suffix in {".txt", ".md"}:
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("gb18030")
            if "\x00" in text:
                raise DocumentInvalid("文本包含二进制内容。")
            chapter, buffer, start = "", [], 1
            for line_no, line in enumerate(text.splitlines(), 1):
                heading = bool(re.match(r"^(?:#{1,6}\s+|第.{1,12}[章节]|\d+(?:\.\d+)*[、.\s])", line.strip()))
                if buffer and (heading or sum(len(s) for s in buffer) + len(line) > 900):
                    sections.append((None, chapter, f"第 {start}–{line_no - 1} 行", "\n".join(buffer)))
                    buffer, start = [], line_no
                if heading:
                    chapter = line.strip().lstrip("# ")[:200]
                buffer.append(line)
            if buffer:
                sections.append((None, chapter, f"第 {start}–{len(text.splitlines())} 行", "\n".join(buffer)))
        elif suffix == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(BytesIO(raw))
            if reader.is_encrypted:
                raise DocumentInvalid("请先解密 PDF 再上传。")
            if len(reader.pages) > 300:
                raise DocumentInvalid("单份资料最多支持 300 页。")
            chapters = {}

            def bookmarks(entries):
                for entry in entries:
                    if isinstance(entry, list):
                        bookmarks(entry)
                    else:
                        number = reader.get_destination_page_number(entry)
                        if number is not None:
                            chapters[number + 1] = entry.title[:200]

            try:
                bookmarks(reader.outline)
            except Exception:
                warnings.append("PDF 书签无法解析，保留真实页码，章节标记未知。")
            chapter = ""
            for i, page in enumerate(reader.pages, 1):
                chapter = chapters.get(i, chapter)
                text = page.extract_text() or ""
                if not text.strip():
                    warnings.append(f"第 {i} 页没有可提取文字（扫描页需要先 OCR）。")
                sections.append((i, chapter, f"第 {i} 页", text))
        elif suffix == ".pptx":
            from pptx import Presentation

            with zipfile.ZipFile(BytesIO(raw)) as archive:
                if sum(f.file_size for f in archive.infolist()) > 80 * 1024 * 1024:
                    raise DocumentInvalid("PPTX 解压内容超过 80MB 限制。")
            slides = Presentation(BytesIO(raw)).slides
            if len(slides) > 300:
                raise DocumentInvalid("单份资料最多支持 300 张幻灯片。")
            for i, slide in enumerate(slides, 1):
                parts = []
                for shape in slide.shapes:
                    if shape.has_text_frame:
                        parts.append(shape.text)
                    if shape.has_table:
                        parts.extend(" | ".join(cell.text for cell in row.cells) for row in shape.table.rows)
                title = slide.shapes.title.text[:200] if slide.shapes.title else ""
                sections.append((i, title, f"幻灯片 {i}", "\n".join(parts)))
        elif suffix == ".docx":
            from app.services.docx_parser import DocxInvalid, sections as docx_sections

            try:
                sections, warnings = docx_sections(raw)
            except DocxInvalid as exc:
                raise DocumentInvalid(str(exc)) from None
        elif suffix == ".ppt":
            raise DocumentInvalid("旧版 .ppt 请先另存为 .pptx；本环境未配置安全的旧格式转换器。")
        else:
            raise DocumentInvalid("支持 PDF、PPTX、DOCX、TXT、MD；旧 PPT 请先另存为 PPTX。")
    except DocumentInvalid:
        raise
    except Exception:
        raise DocumentInvalid("资料解析失败：请检查文件是否损坏、加密或格式与扩展名不符。") from None
    chunks = []
    for page, chapter, locator, text in sections:
        text = text.strip("\r\n") if suffix == ".docx" else text.strip()
        # Stay within individual pages/slides; overlap preserves local context.
        for offset in range(0, max(0, len(text) - 100), 800) if len(text) > 900 else ([0] if text else []):
            chunks.append(
                {"page": page, "chapter": chapter, "locator": locator, "content": text[offset : offset + 900]}
            )
    if not chunks:
        raise DocumentInvalid("没有可索引文字；扫描资料请先 OCR。")
    if len(chunks) > MAX_CHUNKS:
        raise DocumentInvalid("分块超过 300，请拆分资料后上传，避免意外的大批量 API 调用。")
    return chunks, warnings
