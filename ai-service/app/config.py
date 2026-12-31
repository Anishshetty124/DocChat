import os

from dotenv import load_dotenv

load_dotenv()


def read_int(name: str, default: int) -> int:
    return int(os.getenv(name, default))


INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen")
GEMINI_FALLBACK_MODEL = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite")
EMBEDDING_MODEL = os.getenv(
    "EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2"
)
CHUNK_SIZE = read_int("CHUNK_SIZE", 900)
CHUNK_OVERLAP = read_int("CHUNK_OVERLAP", 150)
SIMILARITY_THRESHOLD = float(os.getenv("SIMILARITY_THRESHOLD", "0.28"))
TOP_K = read_int("TOP_K", 5)
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "tiny")

if CHUNK_SIZE < 1 or CHUNK_OVERLAP < 0 or CHUNK_OVERLAP >= CHUNK_SIZE:
    raise ValueError("CHUNK_SIZE must be positive and CHUNK_OVERLAP must be smaller than it.")
if TOP_K < 1:
    raise ValueError("TOP_K must be at least 1.")
if not 0 <= SIMILARITY_THRESHOLD <= 1:
    raise ValueError("SIMILARITY_THRESHOLD must be between 0 and 1.")
