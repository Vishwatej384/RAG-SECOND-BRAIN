import io
import json
import re
from dataclasses import dataclass
from pathlib import Path

import httpx
from bs4 import BeautifulSoup
from docx import Document as DocxDocument
from pypdf import PdfReader


@dataclass
class ParsedPage:
    page_number: int | None
    text: str


@dataclass
class ParsedDocument:
    title: str
    content_type: str
    pages: list[ParsedPage]
    full_text: str


TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".rst",
    ".csv",
    ".py",
    ".js",
    ".ts",
    ".tsx",
    ".jsx",
    ".sql",
    ".yaml",
    ".yml",
    ".toml",
    ".html",
    ".htm",
}


def _clean_text(text: str) -> str:
    text = text.replace("\x00", "")
    text = re.sub(r"\r\n?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def parse_file_bytes(filename: str, raw_bytes: bytes, content_type: str | None = None) -> ParsedDocument:
    ext = Path(filename).suffix.lower()
    stem = Path(filename).stem.replace("_", " ").replace("-", " ").strip() or filename

    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages: list[ParsedPage] = []
        for idx, page in enumerate(reader.pages, start=1):
            extracted = _clean_text(page.extract_text() or "")
            if extracted:
                pages.append(ParsedPage(page_number=idx, text=extracted))
        full_text = "\n\n".join(p.text for p in pages)
        if not full_text.strip():
            raise ValueError("No extractable text found in PDF (scanned image PDFs require OCR).")
        return ParsedDocument(title=stem, content_type=content_type or "application/pdf", pages=pages, full_text=full_text)

    if ext == ".docx":
        doc = DocxDocument(io.BytesIO(raw_bytes))
        blocks = [_clean_text(p.text) for p in doc.paragraphs if p.text and p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                if row_text:
                    blocks.append(row_text)
        full_text = _clean_text("\n\n".join(blocks))
        if not full_text:
            raise ValueError("No text found in DOCX file.")
        return ParsedDocument(
            title=stem,
            content_type=content_type or "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            pages=[ParsedPage(page_number=None, text=full_text)],
            full_text=full_text,
        )

    if ext == ".json":
        decoded = raw_bytes.decode("utf-8", errors="replace")
        try:
            parsed_json = json.loads(decoded)
            full_text = json.dumps(parsed_json, indent=2, ensure_ascii=False)
        except json.JSONDecodeError:
            full_text = decoded
        full_text = _clean_text(full_text)
        return ParsedDocument(
            title=stem,
            content_type=content_type or "application/json",
            pages=[ParsedPage(page_number=None, text=full_text)],
            full_text=full_text,
        )

    if ext in {".html", ".htm"}:
        decoded = raw_bytes.decode("utf-8", errors="replace")
        title, full_text = extract_html_text(decoded, fallback_title=stem)
        return ParsedDocument(
            title=title,
            content_type=content_type or "text/html",
            pages=[ParsedPage(page_number=None, text=full_text)],
            full_text=full_text,
        )

    if ext in TEXT_EXTENSIONS or ext == "":
        full_text = _clean_text(raw_bytes.decode("utf-8", errors="replace"))
        if not full_text:
            raise ValueError("Uploaded file is empty.")
        return ParsedDocument(
            title=stem,
            content_type=content_type or ("text/markdown" if ext == ".md" else "text/plain"),
            pages=[ParsedPage(page_number=None, text=full_text)],
            full_text=full_text,
        )

    raise ValueError(f"Unsupported file type: '{ext}'. Supported: PDF, DOCX, MD, TXT, JSON, CSV, HTML, and code files.")


def extract_html_text(html: str, fallback_title: str = "Web Article") -> tuple[str, str]:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "header", "aside"]):
        tag.decompose()

    title = fallback_title
    if soup.title and soup.title.string:
        title = _clean_text(soup.title.string)[:255] or fallback_title

    main = soup.find("article") or soup.find("main") or soup.body or soup
    lines: list[str] = []
    for elem in main.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "blockquote"]):
        txt = elem.get_text(" ", strip=True)
        if not txt:
            continue
        if elem.name in {"h1", "h2", "h3", "h4"}:
            level = int(elem.name[1])
            lines.append(f"{'#' * level} {txt}")
        elif elem.name == "li":
            lines.append(f"- {txt}")
        else:
            lines.append(txt)

    full_text = _clean_text("\n\n".join(lines))
    if not full_text:
        full_text = _clean_text(main.get_text("\n", strip=True))
    if not full_text:
        raise ValueError("Could not extract readable text from webpage.")
    return title, full_text


async def fetch_and_parse_url(url: str, custom_title: str | None = None) -> ParsedDocument:
    headers = {
        "User-Agent": "SecondBrainRAG/1.0 (+https://localhost; knowledge-ingestion)",
        "Accept": "text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.8",
    }
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get(url, headers=headers)
        resp.raise_for_status()
        ctype = resp.headers.get("content-type", "text/html").split(";")[0].strip().lower()
        if "text/plain" in ctype or "text/markdown" in ctype:
            full_text = _clean_text(resp.text)
            title = custom_title or url.rstrip("/").split("/")[-1] or url
            return ParsedDocument(
                title=title[:255],
                content_type=ctype,
                pages=[ParsedPage(page_number=None, text=full_text)],
                full_text=full_text,
            )
        title, full_text = extract_html_text(resp.text, fallback_title=url)
        return ParsedDocument(
            title=(custom_title or title)[:255],
            content_type="text/html",
            pages=[ParsedPage(page_number=None, text=full_text)],
            full_text=full_text,
        )
