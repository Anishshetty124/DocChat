from dataclasses import dataclass
from threading import RLock

import numpy as np


@dataclass
class Passage:
    user_id: str
    document_id: str
    document_name: str
    text: str
    embedding: np.ndarray


class VectorStore:
    """Small replaceable interface; production adapters can implement the same methods."""

    def replace_document(self, user_id: str, document_id: str, passages: list[Passage]):
        raise NotImplementedError

    def delete_document(self, user_id: str, document_id: str):
        raise NotImplementedError

    def search(self, user_id: str, query_embedding: np.ndarray, limit: int) -> list[tuple[Passage, float]]:
        raise NotImplementedError


class NumpyVectorStore(VectorStore):
    def __init__(self):
        self._passages: list[Passage] = []
        self._lock = RLock()

    def replace_document(self, user_id: str, document_id: str, passages: list[Passage]):
        with self._lock:
            self._passages = [
                item for item in self._passages
                if (item.user_id, item.document_id) != (user_id, document_id)
            ]
            self._passages.extend(passages)

    def delete_document(self, user_id: str, document_id: str):
        with self._lock:
            self._passages = [
                item for item in self._passages
                if (item.user_id, item.document_id) != (user_id, document_id)
            ]

    def search(self, user_id: str, query_embedding: np.ndarray, limit: int):
        with self._lock:
            matches = [item for item in self._passages if item.user_id == user_id]
            if not matches:
                return []
            vectors = np.vstack([item.embedding for item in matches])
            scores = vectors @ query_embedding
            ranked = np.argsort(scores)[::-1][:limit]
            return [(matches[index], float(scores[index])) for index in ranked]
