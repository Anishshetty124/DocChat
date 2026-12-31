import json
import os
import tempfile

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.config import INTERNAL_API_KEY, WHISPER_MODEL
from app.rag import answer_stream, delete_document, index_document

whisper_model = None


app = FastAPI(title="DocChat AI", version="1.0.0")


async def require_internal_key(x_internal_api_key: str = Header(default="")):
    if not INTERNAL_API_KEY or x_internal_api_key != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized service request.")


class IndexRequest(BaseModel):
    user_id: str = Field(min_length=1)
    document_id: str = Field(min_length=1)
    document_name: str = Field(min_length=1, max_length=255)
    text: str = Field(min_length=1, max_length=1_000_000)


class DeleteRequest(BaseModel):
    user_id: str = Field(min_length=1)
    document_id: str = Field(min_length=1)


class AskRequest(BaseModel):
    user_id: str = Field(min_length=1)
    question: str = Field(min_length=1, max_length=4000)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/internal/index", dependencies=[Depends(require_internal_key)])
def index(request: IndexRequest):
    try:
        count = index_document(
            request.user_id, request.document_id, request.document_name, request.text
        )
        return {"chunks": count}
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@app.delete("/internal/documents", dependencies=[Depends(require_internal_key)])
def delete(request: DeleteRequest):
    delete_document(request.user_id, request.document_id)
    return {"deleted": True}


@app.post("/internal/ask", dependencies=[Depends(require_internal_key)])
def ask(request: AskRequest):
    return StreamingResponse(
        answer_stream(request.user_id, request.question),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/internal/transcribe", dependencies=[Depends(require_internal_key)])
async def transcribe(
    audio: UploadFile = File(...),
):
    if audio.content_type not in {"audio/webm", "audio/ogg", "audio/wav", "audio/mp4"}:
        raise HTTPException(status_code=400, detail="Unsupported audio format.")
    payload = await audio.read(15 * 1024 * 1024 + 1)
    if not payload or len(payload) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Audio must be under 15 MB.")

    global whisper_model
    if whisper_model is None:
        from faster_whisper import WhisperModel

        whisper_model = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")

    suffix = ".webm" if audio.content_type == "audio/webm" else ".audio"
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as temporary:
            temporary.write(payload)
            path = temporary.name
        segments, _ = whisper_model.transcribe(path, beam_size=1)
        transcript_parts = []
        for segment in segments:
            if segment.end > 30:
                raise HTTPException(status_code=400, detail="Voice questions must be 30 seconds or shorter.")
            transcript_parts.append(segment.text.strip())
        transcript = " ".join(transcript_parts).strip()
        return {"transcript": transcript}
    finally:
        if "path" in locals() and os.path.exists(path):
            os.remove(path)
