"""DOCX parser and real supplied sample files; no AI, embedding or developer DB."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape
import zipfile

from fastapi import HTTPException
import pytest
from sqlalchemy import select

from app.course_contract import SourceRef
from app.models import CourseDocument, DocumentChunk
from app.services import curriculum
from app.services.document_parser import DocumentInvalid, parse_document
from .test_course_rag import factory as factory, rag as rag

MATERIALS = Path(__file__).resolve().parents[2] / "test_materials" / "i2"
SAMPLES = [
    ("C_Programming_Syllabus.docx", "4dc4fb52acc8926bf9dabd3e451e9f59ddc217c8031722e8e6f424ce2d50130c"),
    ("C_Programming_Loops_Chapter.docx", "81cc5975f5f0c703838dca26422ae6d79e305dbe334194f27cd2c1136d026a42"),
]
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def package(body, styles=None, extra=None, content_type=None):
    """Minimal OOXML test_mock fixture, separate from unchanged user originals."""
    files = {
        "[Content_Types].xml": (
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Override PartName="/word/document.xml" ContentType="'
            + (content_type or "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
            + '"/></Types>'
        ),
        "word/document.xml": f'<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>',
    }
    if styles:
        files["word/styles.xml"] = f'<w:styles xmlns:w="{W}">{styles}</w:styles>'
    files.update(extra or {})
    output = BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return output.getvalue()


def paragraph(text):
    return f'<w:p><w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>'


def test_body_order_heading_inheritance_empty_positions_and_code_whitespace():
    body = (
        '<w:p><w:pPr><w:pStyle w:val="CustomHeading"/></w:pPr><w:r><w:t>循环基础</w:t></w:r></w:p>'
        '<w:p/>' + paragraph("段落在表格前")
        + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>    for (int i = 0; i &lt; 2; ++i) {</w:t>'
        '<w:br/><w:tab/><w:t>printf(&quot;%d\\n&quot;, i);</w:t><w:cr/><w:t>}</w:t></w:r></w:p></w:tc>'
        '<w:tc>' + paragraph("代码解释") + paragraph("第二段") + '</w:tc></w:tr></w:tbl>'
        + paragraph("段落在表格后")
    )
    styles = '<w:style w:styleId="CustomHeading"><w:basedOn w:val="Base"/></w:style>' \
        '<w:style w:styleId="Base"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>'
    chunks, warnings = parse_document("test_mock.docx", package(body, styles))
    assert [c["locator"] for c in chunks] == ["正文第 1 段", "正文第 3 段", "正文表 1 第 1 行", "正文第 4 段"]
    assert all(c["page"] is None and c["chapter"] == "循环基础" for c in chunks)
    assert chunks[2]["content"] == '    for (int i = 0; i < 2; ++i) {\n\tprintf("%d\\n", i);\n} | 代码解释\n第二段'
    assert "无排版页码" in warnings[0]


def test_nested_table_wrappers_hyperlink_and_revision_text():
    nested = '<w:tbl><w:tr><w:tc>' + paragraph("嵌套表格") + '</w:tc></w:tr></w:tbl>'
    body = (
        '<w:sdt><w:sdtContent>' + paragraph("包装段落") + '</w:sdtContent></w:sdt>'
        '<w:tbl><w:tr><w:tc>' + paragraph("外表前") + nested + paragraph("外表后") + '</w:tc></w:tr></w:tbl>'
        '<w:p><w:hyperlink><w:r><w:t>链接显示文字</w:t></w:r></w:hyperlink>'
        '<w:del><w:r><w:delText>删除内容</w:delText></w:r></w:del>'
        '<w:ins><w:r><w:t>插入内容</w:t></w:r></w:ins>'
        '<w:r><w:instrText>不读取域指令</w:instrText></w:r></w:p>'
    )
    chunks, warnings = parse_document("test_mock.docx", package(body))
    assert [c["content"] for c in chunks] == ["包装段落", "外表前\n嵌套表格\n外表后", "链接显示文字插入内容"]
    assert any("含修订" in w for w in warnings)


def test_long_paragraph_coverage_and_chunk_limit():
    text = "    " + "循环边界。" * 500 + "末尾标记"
    chunks, _ = parse_document("test_mock.docx", package(paragraph(text)))
    assert chunks[0]["content"].startswith("    ")
    assert chunks[-1]["content"].endswith("末尾标记")
    assert all(c["locator"] == "正文第 1 段" and len(c["content"]) <= 900 for c in chunks)
    for left, right in zip(chunks, chunks[1:]):
        assert left["content"][-100:] == right["content"][:100]
    with pytest.raises(DocumentInvalid, match="分块超过 300"):
        parse_document("test_mock.docx", package(paragraph("循环") * 301))


@pytest.mark.parametrize("raw", [
    b"not a zip", package(""), package("<w:p>"), package(paragraph("正文"), content_type="application/zip"),
    package(paragraph("正文"), extra={"word/styles.xml": "<!DOCTYPE w [<!ENTITY x 'test_mock'>]><w>&x;</w>"}),
    package(paragraph("正文"), extra={"word/document.xml": '<!DOCTYPE w [<!ENTITY x "test_mock">]><w>&x;</w>'}),
])
def test_invalid_empty_or_dtd_docx_fails_explicitly(raw):
    with pytest.raises(DocumentInvalid):
        parse_document("test_mock.docx", raw)


def test_docx_archive_expansion_is_bounded():
    raw = package(paragraph("正文"), extra={"large.bin": b"0" * (80 * 1024 * 1024)})
    with pytest.raises(DocumentInvalid, match="解压内容超过"):
        parse_document("test_mock.docx", raw)


@pytest.mark.parametrize("filename,encoding", [("test_mock.md", "utf-8-sig"), ("test_mock.txt", "gb18030")])
def test_text_and_markdown_still_use_real_lines(filename, encoding):
    chunks, warnings = parse_document(filename, "# 循环结构\n循环边界与终止条件。".encode(encoding))
    assert not warnings
    assert chunks == [{
        "page": None, "chapter": "循环结构", "locator": "第 1–2 行", "content": "# 循环结构\n循环边界与终止条件。",
    }]


@pytest.mark.parametrize("filename,digest", SAMPLES)
def test_supplied_originals_hash_order_tables_and_locator(filename, digest):
    raw = (MATERIALS / filename).read_bytes()
    assert sha256(raw).hexdigest() == digest
    chunks, warnings = parse_document(filename, raw)
    assert 1 <= len(chunks) <= 300
    assert all(c["page"] is None and c["chapter"] and 0 < len(c["content"]) <= 900 for c in chunks)
    assert len({c["locator"] for c in chunks}) == len(chunks)
    assert "无排版页码" in warnings[0]
    if "Syllabus" in filename:
        assert chunks[0]["content"] == "C 语言程序设计\n课程教学大纲"
        assert any("第4章 | 循环结构" in c["content"] for c in chunks)
        assert chunks[-1]["content"].startswith("TESTS |")
    else:
        code = next(c for c in chunks if "#include" in c["content"])
        assert code["chapter"].startswith("4.2") and code["locator"] == "正文表 6 第 1 行"
        assert '#include <stdio.h>\n\nint main(void)' in code["content"]
        assert '    printf("%lld\\n", sum);' in code["content"]
        assert any(c["content"] == "*\n**\n***\n****" for c in chunks)
        assert chunks[-1]["content"].startswith("教师抽取提示")


@pytest.mark.parametrize("filename,digest", SAMPLES)
def test_real_docx_upload_duplicate_chunks_and_source_validation(client, factory, rag, monkeypatch, filename, digest):
    teacher, student = rag

    def forbidden(*args, **kwargs):
        raise AssertionError("DOCX parsing must not call AI or embedding")

    monkeypatch.setattr("app.services.course_extraction.complete", forbidden)
    monkeypatch.setattr("app.api.materials.embed", forbidden)
    raw = (MATERIALS / filename).read_bytes()

    def upload():
        return client.post(
            "/api/v1/teacher/materials", headers=teacher, data={"course_id": "course-c", "knowledge_ids": "[]"},
            files={"file": (filename, raw, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )

    result = upload()
    assert result.status_code == 201, result.text
    doc = result.json()["data"]
    assert doc["status"] == "parsed" and doc["published"] is False
    duplicate = upload()
    assert duplicate.status_code == 201 and duplicate.json()["data"]["id"] == doc["id"]
    assert duplicate.json()["meta"]["duplicate"] is True
    chunks = client.get(f"/api/v1/teacher/materials/{doc['id']}/curriculum-chunks", headers=teacher)
    assert chunks.status_code == 200 and chunks.json()["data"]["document_revision"] == digest
    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=student).status_code == 404
    assert client.get(f"/api/v1/materials/{doc['id']}/source", headers=teacher).content == raw
    with factory() as db:
        stored = db.get(CourseDocument, doc["id"])
        rows = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == stored.id)))
        assert stored.original == raw and stored.content_hash == digest
        assert all(c.page is None and c.vector is None for c in rows)
        row = next(c for c in rows if "循环" in c.content)
        start = row.content.index("循环")
        source = SourceRef(
            kind="document", reference_id=stored.id, revision=digest, locator=row.locator,
            quote="循环", chunk_id=row.id, char_start=start, char_end=start + 2,
        )
        curriculum.source_valid(db, "course-c", source, set())
        source.char_end += 1
        with pytest.raises(HTTPException) as exc:
            curriculum.source_valid(db, "course-c", source, set())
        assert exc.value.status_code == 422
