import { config } from "../config.js";

const internalHeaders = { "x-internal-api-key": config.internalApiKey };

export async function indexDocument(document) {
  const response = await fetch(`${config.aiServiceUrl}/internal/index`, {
    method: "POST",
    headers: { ...internalHeaders, "content-type": "application/json" },
    body: JSON.stringify({
      user_id: document.userId,
      document_id: document.documentId,
      document_name: document.name,
      text: document.text,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`AI indexing failed (${response.status}).`);
}

export async function purgeDocument(userId, documentId) {
  const response = await fetch(`${config.aiServiceUrl}/internal/documents`, {
    method: "DELETE",
    headers: { ...internalHeaders, "content-type": "application/json" },
    body: JSON.stringify({ user_id: userId, document_id: documentId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`AI document purge failed (${response.status}).`);
}

export async function transcribe(audio) {
  const form = new FormData();
  form.set("audio", new Blob([audio.buffer], { type: audio.mimetype }), audio.originalname);
  const response = await fetch(`${config.aiServiceUrl}/internal/transcribe`, {
    method: "POST",
    headers: internalHeaders,
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.detail || "Speech transcription failed.");
    error.statusCode = response.status;
    throw error;
  }
  return result.transcript;
}

export function askStream(userId, question) {
  return fetch(`${config.aiServiceUrl}/internal/ask`, {
    method: "POST",
    headers: { ...internalHeaders, "content-type": "application/json" },
    body: JSON.stringify({ user_id: userId, question }),
    signal: AbortSignal.timeout(180_000),
  });
}
