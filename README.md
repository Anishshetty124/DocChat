# DocChat

DocChat lets you upload private Markdown and plain-text files, ask questions grounded in those files, and inspect the passages used for each answer. The browser only communicates with the Express API. Express owns sessions, validation, MongoDB access, rate limits, and all calls to the private FastAPI service.

## 1. Local setup

### Requirements

- Node.js 22 or newer and npm
- Python 3.11
- MongoDB 7 or a compatible MongoDB connection string
- A Gemini API key for generated answers
- A working internet connection the first time the embedding model is downloaded
- FFmpeg for local `faster-whisper` audio decoding

The sentence-transformers model (`all-MiniLM-L6-v2`) downloads from Hugging Face when the AI service starts. Gemini uses `gemini-4-hydrogen` by default; `GEMINI_MODEL` is loaded from `ai-service/.env` and passed to the Google Gen AI SDK. A temporary 503 is retried once, then retrieval falls back to `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`). Google currently lists Hydrogen as a stable model with free-tier input/output; `gemini-2.5-flash` is deprecated and automatically routes to `gemini-3.5-flash-lite`. `faster-whisper` downloads the configured Whisper model the first time someone records a voice question. `WHISPER_MODEL=tiny` is a quick local default; set it to `base` for better transcription quality at the cost of more memory and startup/download time.

### Run the services separately

1. Start MongoDB locally.
2. Copy each example file to the indicated local environment file and fill in the values:

   ```powershell
   Copy-Item server\.env.example server\.env
   Copy-Item ai-service\.env.example ai-service\.env
   Copy-Item client\.env.example client\.env.local
   ```

   Set the same random `INTERNAL_API_KEY` in `server\.env` and `ai-service\.env`. Set a long, unique `JWT_SECRET` in `server\.env`. Set `GEMINI_API_KEY` in `ai-service\.env`.

3. In separate terminals, install and start each service:

   ```powershell
   cd ai-service
   py -3.11 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```

   ```powershell
   cd server
   npm ci
   npm run dev
   ```

   ```powershell
   cd client
   npm ci
   npm run dev
   ```

4. Open [http://localhost:3000](http://localhost:3000), create an account, and upload a `.txt` or `.md` file. The API is at `http://localhost:4000`; FastAPI is internal and should not be exposed to a browser.

For production, set `COOKIE_SECURE=true`, use HTTPS, use independent random secrets, and set `CLIENT_ORIGIN` to the exact frontend origin. The local examples deliberately use HTTP for local development.

### Optional Docker Compose

Copy the root compose environment example and set both required random secrets plus the Gemini key:

```powershell
Copy-Item .env.example .env
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). Compose starts MongoDB, the FastAPI service, the Express API, and Next.js. The first AI-service startup can take a while while it downloads the embedding model. MongoDB data and cached model files are stored in named volumes.

The compose vector index is intentionally in memory to keep this take-home implementation easy to run and explain. Restarting the AI container clears its document vectors; re-upload documents after such a restart. For durable deployments, replace the `VectorStore` adapter with a persistent vector database and keep model/index readiness in a managed lifecycle.

## 2. How a question travels through the system

```text
┌──────────────────────────┐
│ Browser: Next.js client  │
│ UI, editable transcript  │
└─────────────┬────────────┘
              │ Cookie-authenticated HTTP / SSE
              │ (the browser calls Express only)
              ▼
┌──────────────────────────┐        ┌──────────────────────┐
│ Express API gateway      │───────▶│ MongoDB              │
│ Auth, validation, limits │        │ Users, docs, chats   │
└─────────────┬────────────┘        └──────────────────────┘
              │ Internal API key
              ▼
┌──────────────────────────┐        ┌──────────────────────┐
│ FastAPI AI service       │───────▶│ Gemini API           │
│ Chunk, embed, retrieve,  │        │ Grounded answer text │
│ stream, transcribe       │        └──────────────────────┘
└─────────────┬────────────┘
              │
              ├── NumPy vector store: user/document-scoped passages
              └── faster-whisper: local audio transcription
```

1. Express verifies the HTTP-only JWT cookie, validates the question, and passes the authenticated user ID to FastAPI over the internal network.
2. FastAPI embeds the question and searches only passages with that user ID. It filters results below `SIMILARITY_THRESHOLD`.
3. If no passage passes the threshold, the service streams the exact no-answer message without calling Gemini. Otherwise, Gemini receives only the retrieved passages and an instruction not to use outside knowledge. The selected source names and passages are sent as a separate SSE event before answer tokens.
4. Express relays SSE to the browser and saves the completed question, answer, and cited passages to the user's conversation in MongoDB.
5. On document deletion, Express first purges that user's document from FastAPI's vector store; only after that succeeds does it delete the MongoDB metadata. A failed purge returns an error instead of claiming deletion.

## 3. Key engineering decisions

- **API boundary:** The browser has no Python URL or internal API credential. CORS is restricted to `CLIENT_ORIGIN`; Express sends the internal key on each service-to-service request.
- **Auth and ownership:** Passwords use bcrypt with 12 rounds. Express signs JWTs in HTTP-only, same-site cookies. Document reads/deletes, chat history, indexing, and retrieval all use the authenticated user's ID. The Next.js proxy redirects requests without a session cookie; Express independently enforces auth, so the UI check is not a security boundary.
- **File validation:** The browser gives quick feedback; Express repeats extension, MIME, actual size, UTF-8, and content checks before indexing. The maximum is 1 MiB. Only `.txt` and `.md` files with text MIME types are accepted.
- **Chunking:** Paragraph boundaries are preferred up to `CHUNK_SIZE=900` characters. Long paragraphs are split into bounded pieces. Up to `CHUNK_OVERLAP=150` characters are retained around boundaries so a sentence near a split does not lose its context. These character-based defaults are adjustable for experiments.
- **Embeddings and retrieval:** `sentence-transformers/all-MiniLM-L6-v2` runs locally. Embeddings are normalized; a dot product is therefore cosine similarity. The default `SIMILARITY_THRESHOLD=0.28` and `TOP_K=5` are explicit, tunable guardrails, not a guarantee of truth. Broad summary questions can use the top user-owned chunks below the cutoff; other questions still have to pass the threshold. Tune the threshold against representative questions and documents before production use.
- **Vector store seam:** `VectorStore` defines document replacement, deletion, and user-scoped search; `NumpyVectorStore` is the small in-memory implementation. A persistent pgvector, Qdrant, or Pinecone implementation can replace it behind that interface. The in-memory implementation is single-process and loses its index on restart.
- **Answers and citations:** The selected passages travel with the response and are persisted in chat history. Each citation expands to show both the source document name and exact retrieved passage. The model prompt and threshold no-answer branch reduce unsupported answers; evaluate them with adversarial and missing-answer cases before relying on them for critical work.
- **Speech:** `faster-whisper` runs locally with a configurable `tiny` or `base` model. Recording UI stops at 30 seconds; the AI service also rejects transcripts whose detected segments exceed the limit. The transcript returns to the composer so the user can edit it before sending. Voice answers are not generated.
- **Streaming and limits:** FastAPI streams answer events, Express proxies them, and the UI renders tokens as they arrive. Auth, question, and transcription routes have separate rate limits. Document uploads are bounded in memory to 1 MiB.

## 4. What is left out / what I would improve

- Replace the in-memory vector store with durable, tenant-filtered pgvector or Qdrant storage. Add an indexing status/outbox so MongoDB metadata and vector writes can recover reliably across service failures and restarts.
- Move uploads and durable document originals to encrypted object storage if reprocessing or download is needed. This version intentionally keeps only metadata in MongoDB and sends text to the internal indexer; it does not retain the original file.
- Add automated integration tests for tenant isolation, upload edge cases, delete failures, stream cancellation, and model no-answer behavior, plus browser-level accessibility and responsive tests.
- Add observability (structured request IDs, metrics, tracing), health/readiness checks for model loading, retries with bounded backoff, and graceful shutdown. The AI model is loaded in the service process and can make cold start expensive.
- Add conversation threads, pagination, user-controlled conversation deletion, and a retention policy. The current implementation stores one capped history of 100 messages per account.
- Add a CSRF token strategy before deploying the cookie-authenticated API across unrelated site origins. Keep HTTPS and `SameSite` cookie settings aligned with the deployment topology.
- Tune retrieval with an evaluation set, reranking, hybrid keyword search, and passage-level citation checks. The score cutoff is a helpful guardrail, not a calibrated confidence probability.
- CPU-only `faster-whisper` can take a few seconds to transcribe locally, especially on first load; pre-warming the model or using GPU/hosted STT could reduce that latency.
- Productionize deployment with secret management, dependency lockfiles, image scanning, non-root service users, resource limits, and a private network between Express and FastAPI.

## 5. AI tools used

- **GitHub Copilot:** Scaffolded boilerplate, helped debug the Windows/Next.js standalone setup, hardened SSE error handling, and added the Gemini 503 retry/fallback.
- **Gemini:** Helped with architecture planning, edge-case review, and README/walkthrough structure. It also powers runtime answer generation, using `gemini-4-hydrogen` with `gemini-3.5-flash-lite` as the fallback.
