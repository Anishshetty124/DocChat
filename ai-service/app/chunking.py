import re

from app.config import CHUNK_OVERLAP, CHUNK_SIZE


def _split_long_text(text: str) -> list[str]:
    pieces: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + CHUNK_SIZE, len(text))
        pieces.append(text[start:end])
        if end == len(text):
            break
        start = end - CHUNK_OVERLAP
    return pieces


def split_document(text: str) -> list[str]:
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", text) if part.strip()]
    chunks: list[str] = []
    current = ""

    for paragraph in paragraphs:
        if len(paragraph) > CHUNK_SIZE:
            if current:
                chunks.append(current)
                current = ""
            chunks.extend(_split_long_text(paragraph))
            continue

        candidate = f"{current}\n\n{paragraph}" if current else paragraph
        if len(candidate) <= CHUNK_SIZE:
            current = candidate
            continue

        if current:
            chunks.append(current)
            overlap = current[-CHUNK_OVERLAP:] if CHUNK_OVERLAP else ""
            combined = f"{overlap}\n\n{paragraph}".strip()
            if len(combined) > CHUNK_SIZE:
                pieces = _split_long_text(combined)
                chunks.extend(pieces[:-1])
                current = pieces[-1]
            else:
                current = combined
        else:
            current = paragraph

    if current:
        chunks.append(current)
    return chunks
