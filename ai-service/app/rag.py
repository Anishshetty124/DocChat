import json
import re
import sys
import time
import traceback
from collections.abc import Iterator

import numpy as np
from google import genai
from google.genai.errors import ServerError
from google.genai import types
from sentence_transformers import SentenceTransformer

from app.chunking import split_document
from app.config import (
    EMBEDDING_MODEL,
    GEMINI_API_KEY,
    GEMINI_FALLBACK_MODEL,
    GEMINI_MODEL,
    SIMILARITY_THRESHOLD,
    TOP_K,
)
from app.vector_store import NumpyVectorStore, Passage

NO_ANSWER = "I couldn't find the answer to that in your uploaded documents."
STREAM_ERROR = "Sorry, I couldn't generate a response. Please try again."
vector_store = NumpyVectorStore()
embedding_model = SentenceTransformer(EMBEDDING_MODEL)
gemini = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None


def embed(texts: list[str]) -> np.ndarray:
    vectors = embedding_model.encode(texts, normalize_embeddings=True)
    return np.asarray(vectors, dtype=np.float32)


def index_document(user_id: str, document_id: str, name: str, text: str):
    chunks = split_document(text)
    if not chunks:
        raise ValueError("The document does not contain any readable text.")
    vectors = embed(chunks)
    passages = [
        Passage(user_id, document_id, name, chunk, vectors[index])
        for index, chunk in enumerate(chunks)
    ]
    vector_store.replace_document(user_id, document_id, passages)
    return len(passages)


def delete_document(user_id: str, document_id: str):
    vector_store.delete_document(user_id, document_id)


def is_summary_query(question: str) -> bool:
    normalized = question.casefold()
    words = set(re.findall(r"[a-z]+", normalized))
    summary_terms = {
        "about",
        "summary",
        "summaries",
        "summarize",
        "summarise",
        "overview",
        "explain",
        "explanation",
        "description",
        "descriptions",
        "describe",
        "gist",
    }
    main_points = {"main", "points"} <= words or {"main", "point"} <= words
    key_points = {"key", "points"} <= words or {"key", "point"} <= words
    whats_in = re.search(r"\bwhat(?:'s| is)\s+in\b", normalized)
    return (
        bool(words & summary_terms)
        or {"what", "this"} <= words
        or main_points
        or key_points
        or whats_in is not None
    )


def find_passages(user_id: str, question: str, include_below_threshold: bool = False):
    results = vector_store.search(user_id, embed([question])[0], TOP_K)
    return [
        (passage, score)
        for passage, score in results
        if include_below_threshold or score >= SIMILARITY_THRESHOLD
    ]


def answer_stream(user_id: str, question: str) -> Iterator[str]:
    try:
        summary_query = is_summary_query(question)
        debug_summary_query = question.strip().casefold().rstrip("?.!") == (
            "what the text file is about"
        )
        matches = find_passages(
            user_id,
            question,
            include_below_threshold=summary_query,
        )
        if debug_summary_query:
            print(
                f"RAG debug: is_summary_query={summary_query}, "
                f"retrieved_passages={len(matches)}",
                file=sys.stdout,
                flush=True,
            )
        if not matches:
            yield "data: " + json.dumps(NO_ANSWER) + "\n\n"
            yield "event: done\ndata: {}\n\n"
            return
        if gemini is None:
            raise RuntimeError("GEMINI_API_KEY is required to answer questions.")

        sources = [
            {
                "documentId": passage.document_id,
                "documentName": passage.document_name,
                "passage": passage.text,
                "score": round(score, 4),
            }
            for passage, score in matches
        ]
        context = "\n\n".join(
            f"[Source {index + 1}: {item['documentName']}]\n{item['passage']}"
            for index, item in enumerate(sources)
        )
        instruction = (
            "Summarize what the provided passages are about using only the text given. "
            "Do not return the no-answer message unless there are no passages."
            if summary_query
            else (
                "Answer ONLY using the provided passages. If the passages don't contain "
                f"the answer, respond exactly with: {NO_ANSWER}"
            )
        )
        prompt = (
            f"{instruction}\n\n"
            f"Passages:\n{context}\n\nQuestion: {question}"
        )

        yield "event: sources\ndata: " + json.dumps(sources) + "\n\n"
        answer_parts = []
        model_succeeded = False
        models = [GEMINI_MODEL]
        if GEMINI_FALLBACK_MODEL and GEMINI_FALLBACK_MODEL != GEMINI_MODEL:
            models.append(GEMINI_FALLBACK_MODEL)
        for model in models:
            for attempt in range(2):
                try:
                    stream = gemini.models.generate_content_stream(
                        model=model,
                        contents=prompt,
                        config=types.GenerateContentConfig(
                            system_instruction=instruction,
                            temperature=0.1,
                        ),
                    )
                    for part in stream:
                        chunk_text = getattr(part, "text", None)
                        if isinstance(chunk_text, str) and chunk_text:
                            answer_parts.append(chunk_text)
                            yield "data: " + json.dumps(chunk_text) + "\n\n"
                    model_succeeded = True
                    break
                except Exception as error:
                    unavailable = isinstance(error, ServerError) and error.code == 503
                    if not unavailable or answer_parts:
                        raise
                    if attempt == 0:
                        time.sleep(1)
                        continue
                    break
            if model_succeeded:
                break

        answer_text = "".join(answer_parts).strip()
        if debug_summary_query:
            print(
                f"RAG debug: Gemini returned NO_ANSWER={answer_text == NO_ANSWER}",
                file=sys.stdout,
                flush=True,
            )
        if not model_succeeded or not answer_text:
            yield "event: error\ndata: " + json.dumps(STREAM_ERROR) + "\n\n"
    except Exception as error:
        print(f"Document answer stream failed: {error}", file=sys.stdout, flush=True)
        traceback.print_exc(file=sys.stdout)
        yield "event: error\ndata: " + json.dumps(STREAM_ERROR) + "\n\n"
    yield "event: done\ndata: {}\n\n"
