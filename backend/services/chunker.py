import re
from dataclasses import dataclass

from backend.services.parsers import ParsedPage


@dataclass
class TextChunk:
    chunk_index: int
    content: str
    section_heading: str | None
    page_number: int | None
    token_count: int


def estimate_tokens(text: str) -> int:
    # Fast, deterministic token approximation (~4 chars/token for English/code)
    return max(1, (len(text) + 3) // 4)


def _split_paragraphs_with_headings(text: str) -> list[tuple[str | None, str]]:
    """Split text into blocks preserving the active markdown heading context."""
    lines = text.splitlines()
    blocks: list[tuple[str | None, str]] = []
    current_heading: str | None = None
    buf: list[str] = []
    in_code_block = False

    def flush() -> None:
        joined = "\n".join(buf).strip()
        if joined:
            blocks.append((current_heading, joined))
        buf.clear()

    heading_re = re.compile(r"^(#{1,4})\s+(.+)$")

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_code_block = not in_code_block
            buf.append(line)
            continue

        if not in_code_block:
            h_match = heading_re.match(stripped)
            if h_match:
                flush()
                current_heading = h_match.group(2).strip()[:250]
                buf.append(line)
                continue
            if stripped == "":
                flush()
                continue

        buf.append(line)

    flush()
    return blocks


def _split_long_block(block: str, max_chars: int, overlap_chars: int) -> list[str]:
    if len(block) <= max_chars:
        return [block]

    sentences = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9`\"'(\[])", block)
    if len(sentences) == 1:
        # Hard split by words/lines
        pieces: list[str] = []
        start = 0
        while start < len(block):
            end = min(len(block), start + max_chars)
            if end < len(block):
                space_idx = block.rfind(" ", start + max_chars // 2, end)
                if space_idx != -1:
                    end = space_idx
            pieces.append(block[start:end].strip())
            if end >= len(block):
                break
            start = max(end - overlap_chars, start + 1)
        return [p for p in pieces if p]

    chunks: list[str] = []
    current = ""
    for sent in sentences:
        if not current:
            current = sent
        elif len(current) + 1 + len(sent) <= max_chars:
            current = f"{current} {sent}"
        else:
            chunks.append(current.strip())
            tail = current[-overlap_chars:].strip() if overlap_chars > 0 else ""
            current = f"{tail} {sent}".strip() if tail else sent
    if current.strip():
        chunks.append(current.strip())
    return chunks


def chunk_pages(
    pages: list[ParsedPage],
    chunk_size: int = 900,
    chunk_overlap: int = 160,
) -> list[TextChunk]:
    """Structure-aware recursive chunker preserving headings and page numbers."""
    chunks: list[TextChunk] = []
    chunk_idx = 0

    for page in pages:
        blocks = _split_paragraphs_with_headings(page.text)
        current_parts: list[str] = []
        current_heading: str | None = None
        current_len = 0

        def emit_current() -> None:
            nonlocal chunk_idx, current_parts, current_len
            combined = "\n\n".join(current_parts).strip()
            if not combined:
                current_parts = []
                current_len = 0
                return
            chunks.append(
                TextChunk(
                    chunk_index=chunk_idx,
                    content=combined,
                    section_heading=current_heading,
                    page_number=page.page_number,
                    token_count=estimate_tokens(combined),
                )
            )
            chunk_idx += 1

            # Retain trailing overlap context
            if chunk_overlap > 0 and len(combined) > chunk_overlap:
                overlap_text = combined[-chunk_overlap:]
                # Align to word boundary
                first_space = overlap_text.find(" ")
                if first_space != -1 and first_space < len(overlap_text) - 20:
                    overlap_text = overlap_text[first_space + 1 :]
                current_parts = [overlap_text]
                current_len = len(overlap_text)
            else:
                current_parts = []
                current_len = 0

        for heading, block in blocks:
            sub_blocks = _split_long_block(block, max_chars=chunk_size, overlap_chars=chunk_overlap)
            for sub in sub_blocks:
                if heading and current_heading and heading != current_heading and current_len >= chunk_size // 3:
                    emit_current()
                    current_parts = []
                    current_len = 0

                if current_len + len(sub) + 2 > chunk_size and current_parts:
                    emit_current()

                if heading:
                    current_heading = heading
                current_parts.append(sub)
                current_len += len(sub) + 2

        if current_parts:
            combined = "\n\n".join(current_parts).strip()
            if combined:
                chunks.append(
                    TextChunk(
                        chunk_index=chunk_idx,
                        content=combined,
                        section_heading=current_heading,
                        page_number=page.page_number,
                        token_count=estimate_tokens(combined),
                    )
                )
                chunk_idx += 1

    return chunks
