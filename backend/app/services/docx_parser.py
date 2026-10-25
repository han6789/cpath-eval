"""Read DOCX main-body text in order without rendering pages or following links."""

from io import BytesIO
import re
from xml.etree import ElementTree as ET
import zipfile

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
LIMITATION = "DOCX 按正文段落/表格行定位，无排版页码；不解析图片、公式、页眉页脚、批注及文本框。"


class DocxInvalid(ValueError):
    pass


class _NoDoctype(ET.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise DocxInvalid("DOCX XML 不允许 DTD 或实体声明。")


def _xml(raw):
    return ET.fromstring(raw, parser=ET.XMLParser(target=_NoDoctype()))


def _text(element):
    if element.tag in {W + name for name in ("del", "drawing", "pict", "txbxContent", "instrText")}:
        return ""
    if element.tag == W + "t":
        return element.text or ""
    if element.tag in {W + "br", W + "cr"}:
        return "\n"
    if element.tag == W + "tab":
        return "\t"
    if element.tag == W + "noBreakHyphen":
        return "\u2011"
    return "".join(_text(child) for child in element)


def _blocks(parent):
    for child in parent:
        if child.tag in {W + "p", W + "tbl"}:
            yield child
        elif child.tag in {W + name for name in ("sdt", "sdtContent", "customXml", "ins")}:
            yield from _blocks(child)


def _rows(table):
    for row in table.findall(W + "tr"):
        cells = []
        for cell in row.findall(W + "tc"):
            parts = []
            for block in _blocks(cell):
                parts.extend([_text(block)] if block.tag == W + "p" else _rows(block))
            cells.append("\n".join(parts))
        yield " | ".join(cells) if any(c.strip() for c in cells) else ""


def sections(raw):
    """Return existing parser section tuples; positions count empty body paragraphs too."""
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) > 2000 or sum(e.file_size for e in entries) > 80 * 1024 * 1024:
            raise DocxInvalid("DOCX 解压内容超过 80MB 或文件项超过 2000。")
        if len({e.filename for e in entries}) != len(entries) or any(e.flag_bits & 1 for e in entries):
            raise DocxInvalid("DOCX 包含重复文件项或加密内容。")
        types = _xml(archive.read("[Content_Types].xml"))
        if not any(
            e.attrib.get("PartName") == "/word/document.xml" and e.attrib.get("ContentType") == CONTENT_TYPE
            for e in types
        ):
            raise DocxInvalid("文件不是受支持的 DOCX 文档。")
        root = _xml(archive.read("word/document.xml"))
        body = root.find(W + "body")
        if root.tag != W + "document" or body is None:
            raise DocxInvalid("DOCX 缺少可识别的正文。")
        styles = {}
        if "word/styles.xml" in archive.namelist():
            styles = {s.get(W + "styleId"): s for s in _xml(archive.read("word/styles.xml"))}

    def heading(paragraph, text):
        style = paragraph.find(W + "pPr/" + W + "pStyle")
        style_id = style.get(W + "val", "") if style is not None else ""
        properties, seen = [paragraph], set()
        while style_id and style_id not in seen:
            seen.add(style_id)
            if re.fullmatch(r"(?:heading\s*[1-9]|title|标题\s*[1-9])", style_id, re.I):
                return True
            style = styles.get(style_id)
            if style is None:
                break
            properties.append(style)
            name = style.find(W + "name")
            if name is not None and re.fullmatch(r"(?:heading\s*[1-9]|title|标题\s*[1-9])", name.get(W + "val", ""), re.I):
                return True
            base = style.find(W + "basedOn")
            style_id = base.get(W + "val", "") if base is not None else ""
        for prop in properties:
            level = prop.find(W + "pPr/" + W + "outlineLvl")
            if level is not None:
                return level.get(W + "val") in {str(i) for i in range(9)}
        return len(text) <= 200 and bool(re.match(r"^(?:第\s*.{1,12}[章节]|[一二三四五六七八九十]+、|\d+(?:\.\d+)+\s)", text))

    result, chapter, paragraph_no, table_no = [], "", 0, 0
    for block in _blocks(body):
        if block.tag == W + "p":
            paragraph_no += 1
            text = _text(block)
            if text.strip():
                if heading(block, text):
                    chapter = text.strip()[:200]
                result.append((None, chapter, f"正文第 {paragraph_no} 段", text))
        else:
            table_no += 1
            for row_no, text in enumerate(_rows(block), 1):
                if text.strip():
                    result.append((None, chapter, f"正文表 {table_no} 第 {row_no} 行", text))
    warnings = [LIMITATION]
    if any(root.iter(W + "ins")) or any(root.iter(W + "del")):
        warnings.append("DOCX 含修订：提取插入文字、跳过删除文字；请教师核对原件修订。")
    return result, warnings
