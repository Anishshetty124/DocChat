"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AudioLines, Bot, FileText, LogOut, Mic, Paperclip, Plus, Send, Trash2,
} from "lucide-react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api";
const STREAM_ERROR = "Sorry, I couldn't generate a response. Please try again.";

async function api(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
  });
  const result = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : {};
  if (!response.ok) throw new Error(result.error || "Something went wrong. Please try again.");
  return result;
}

function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function SourceCards({ sources }) {
  if (!sources?.length) return null;
  const uniqueSources = [...new Map(
    sources.map((source) => [source.documentId || source.documentName, source]),
  ).values()];
  return (
    <div className="source-list">
      {uniqueSources.map((source) => (
        <details className="source-card" key={source.documentId || source.documentName}>
          <summary><FileText size={15} />{source.documentName}</summary>
          <p className="source-passage">{source.passage}</p>
        </details>
      ))}
    </div>
  );
}

export default function Home() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef(null);
  const messagesEnd = useRef(null);
  const recorder = useRef(null);
  const recordingStream = useRef(null);
  const timer = useRef(null);
  const chunks = useRef([]);
  const activeStream = useRef(null);
  const voiceRequestVersion = useRef(0);

  const loadWorkspace = useCallback(async () => {
    try {
      const [me, docs, history] = await Promise.all([
        api("/auth/me"),
        api("/documents"),
        api("/chat"),
      ]);
      setUser(me.user);
      setDocuments(docs.documents);
      setMessages(history.messages.map((message) => ({
        ...message,
        sources: message.sources || [],
        id: message._id || `${message.role}-${message.createdAt}`,
      })));
    } catch (loadError) {
      if (loadError.message.toLowerCase().includes("sign in") || loadError.message.toLowerCase().includes("session")) {
        router.replace("/login");
        return;
      }
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { loadWorkspace(); }, [loadWorkspace]);
  useEffect(() => { messagesEnd.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  useEffect(() => () => {
    activeStream.current?.abort();
    voiceRequestVersion.current += 1;
    clearInterval(timer.current);
    recorder.current?.state === "recording" && recorder.current.stop();
    recordingStream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function clearChat() {
    activeStream.current?.abort();
    activeStream.current = null;
    voiceRequestVersion.current += 1;
    clearInterval(timer.current);
    recorder.current?.state === "recording" && recorder.current.stop();
    recordingStream.current?.getTracks().forEach((track) => track.stop());
    setMessages([]);
    setError("");
    setQuestion("");
    setSending(false);
    setRecording(false);
    setRecordingSeconds(0);
    setTranscribing(false);
  }

  async function uploadDocument(file) {
    if (!file) return;
    setError("");
    const extension = file.name.split(".").pop()?.toLowerCase();
    const supportedType = ["text/plain", "text/markdown"].includes(file.type);
    const extensionMatches = extension === "txt" ? file.type === "text/plain"
      : extension === "md" && ["text/plain", "text/markdown"].includes(file.type);
    if (!["txt", "md"].includes(extension) || !supportedType || !extensionMatches) {
      setError("Only .txt and .md files with a supported text MIME type can be uploaded.");
      return;
    }
    if (file.size > 1_048_576) {
      setError("Files must be no larger than 1 MB.");
      return;
    }
    const form = new FormData();
    form.set("file", file);
    try {
      const result = await api("/documents", { method: "POST", body: form });
      setDocuments((current) => [result.document, ...current]);
    } catch (uploadError) {
      setError(uploadError.message);
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function deleteDocument(documentId) {
    setError("");
    try {
      await api(`/documents/${documentId}`, { method: "DELETE" });
      setDocuments((current) => current.filter((document) => document._id !== documentId));
      setMessages((current) => current.map((message) => ({
        ...message,
        sources: message.sources.filter((source) => source.documentId !== documentId),
      })));
    } catch (deleteError) {
      setError(deleteError.message);
    }
  }

  async function sendQuestion(text = question) {
    const trimmed = text.trim();
    if (!trimmed || sending || documents.length === 0) return;
    setError("");
    setQuestion("");
    setSending(true);
    const userMessage = { id: crypto.randomUUID(), role: "user", content: trimmed, sources: [] };
    const assistantId = crypto.randomUUID();
    setMessages((current) => [...current, userMessage, {
      id: assistantId, role: "assistant", content: "", sources: [], pending: true,
    }]);
    const controller = new AbortController();
    activeStream.current = controller;

    try {
      const response = await fetch(`${API_URL}/chat/ask`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Couldn't get an answer. Please try again.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let sources = [];
      let content = "";
      function handleEvent(raw) {
        if (activeStream.current !== controller) return;
        const eventType = raw.match(/^event:\s*(.+)$/m)?.[1]?.trim();
        const data = raw.match(/^data:\s*(.+)$/m)?.[1];
        if (!data) return;
        const value = JSON.parse(data);
        if (eventType === "sources" && Array.isArray(value)) sources = value;
        else if (eventType === "error") throw new Error(value);
        else if (typeof value === "string") content += value;
        setMessages((current) => current.map((message) => message.id === assistantId
          ? { ...message, content, sources, pending: true }
          : message));
      }
      while (true) {
        const { value, done } = await reader.read();
        if (activeStream.current !== controller) return;
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const events = pending.split("\n\n");
        pending = events.pop() || "";
        for (const event of events) handleEvent(event);
      }
      pending += decoder.decode();
      if (pending.trim()) handleEvent(pending);
      if (!content.trim()) {
        setError(STREAM_ERROR);
        setMessages((current) => current.map((message) => message.id === assistantId
          ? { ...message, content: STREAM_ERROR, pending: false }
          : message));
        return;
      }
      setMessages((current) => current.map((message) => message.id === assistantId
        ? { ...message, pending: false }
        : message));
    } catch (sendError) {
      if (controller.signal.aborted || activeStream.current !== controller) return;
      setMessages((current) => current.map((message) => message.id === assistantId
        ? { ...message, content: STREAM_ERROR, pending: false }
        : message));
      setQuestion(trimmed);
      setError(sendError.message || STREAM_ERROR);
    } finally {
      if (activeStream.current === controller) {
        activeStream.current = null;
        setSending(false);
      }
    }
  }

  async function finishRecording(audioBlob, mimeType, requestVersion) {
    if (requestVersion !== voiceRequestVersion.current) return;
    setRecording(false);
    setRecordingSeconds(0);
    clearInterval(timer.current);
    recordingStream.current?.getTracks().forEach((track) => track.stop());
    if (!audioBlob?.size) return;
    setTranscribing(true);
    setError("");
    const extension = mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "mp4" : "webm";
    const form = new FormData();
    form.set("audio", audioBlob, `voice-question.${extension}`);
    try {
      const result = await api("/transcribe", { method: "POST", body: form });
      if (requestVersion === voiceRequestVersion.current) setQuestion(result.transcript);
    } catch (transcribeError) {
      if (requestVersion === voiceRequestVersion.current) setError(transcribeError.message);
    } finally {
      if (requestVersion === voiceRequestVersion.current) setTranscribing(false);
    }
  }

  async function startRecording() {
    const requestVersion = voiceRequestVersion.current;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("Voice recording isn't supported by this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestVersion !== voiceRequestVersion.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      recordingStream.current = stream;
      const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((item) => MediaRecorder.isTypeSupported(item));
      const activeRecorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
      recorder.current = activeRecorder;
      chunks.current = [];
      activeRecorder.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      activeRecorder.onstop = () => {
        if (requestVersion !== voiceRequestVersion.current) return;
        const mimeType = (activeRecorder.mimeType || "audio/webm").split(";")[0];
        const blob = new Blob(chunks.current, { type: mimeType });
        finishRecording(blob, mimeType, requestVersion);
      };
      activeRecorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      timer.current = setInterval(() => {
        setRecordingSeconds((seconds) => {
          if (seconds >= 29) {
            activeRecorder.stop();
            return 30;
          }
          return seconds + 1;
        });
      }, 1000);
    } catch {
      if (requestVersion === voiceRequestVersion.current) {
        setError("Microphone access was blocked. Allow microphone access and try again.");
      }
    }
  }

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  if (loading) {
    return <main className="auth-page"><div className="auth-card"><div className="skeleton" style={{ width: "60%", height: 22 }} /><div className="skeleton" style={{ marginTop: 18, width: "100%" }} /></div></main>;
  }

  return (
    <main className="app-shell">
      <input
        ref={fileInput}
        id="file-upload"
        className="file-input"
        type="file"
        accept=".txt,.md,text/plain,text/markdown"
        onChange={(event) => uploadDocument(event.target.files?.[0])}
      />
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><AudioLines size={20} /></span>docchat</div>
        <label className="upload-button" htmlFor="file-upload"><Plus size={15} /> Add documents</label>
        <div className="nav-caption">Your library · {documents.length}</div>
        <div className="doc-list">
          {documents.length === 0 && <div className="empty-docs">Your library is empty. Add a text or Markdown file to start asking questions.</div>}
          {documents.map((document) => (
            <div className="doc-row" key={document._id}>
              <FileText size={16} color="#7770ed" />
              <span className="doc-name" title={document.name}>{document.name}</span>
              <span className="doc-size">{formatBytes(document.size)}</span>
              <button className="icon-button" aria-label={`Delete ${document.name}`} title="Delete document" onClick={() => deleteDocument(document._id)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="user-chip">
            <div className="avatar">{user?.name?.slice(0, 1).toUpperCase() || "U"}</div>
            <div className="user-info"><div className="user-name">{user?.name}</div><div className="user-email">{user?.email}</div></div>
            <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>

      <section className="main-panel">
        <header className="topbar">
          <div><div className="top-title">Document assistant</div><div className="top-subtitle">Answers grounded in your own files</div></div>
          <div className="topbar-actions">
            <button
              className="secondary-button new-chat-button"
              type="button"
              aria-label="Clear chat"
              title="Clear chat"
              disabled={!messages.length && !sending && !question && !error && !recording && !transcribing}
              onClick={clearChat}
            >
              <Plus size={14} /><span className="new-chat-label">New chat</span>
            </button>
            <label className="upload-button mobile-upload" htmlFor="file-upload"><Plus size={14} /> Upload</label>
            <div className="status-pill"><span className="status-dot" />Private workspace</div>
            <button className="icon-button mobile-account" aria-label="Sign out" onClick={signOut}><LogOut size={17} /></button>
          </div>
        </header>

        <div className="content">
          <section className="chat-area">
            {error && <div className="alert" role="alert">{error}</div>}
            <div className="messages">
              {messages.length === 0 ? (
                <div className="welcome">
                  <div className="welcome-icon"><Bot size={27} /></div>
                  {documents.length ? (
                    <>
                      <h1>Your documents, understood.</h1>
                      <p>Ask a question and DocChat will find relevant passages in your files. Every answer comes with sources you can check.</p>
                      <button className="suggestion" onClick={() => setQuestion("What are the key points in my documents?")}>What are the key points in my documents?</button>
                    </>
                  ) : (
                    <>
                      <h1>Start with a document.</h1>
                      <p>Upload a .txt or .md file to build your private library. Then ask questions and see the exact passages behind each answer.</p>
                      <label className="suggestion" htmlFor="file-upload"><Paperclip size={14} style={{ marginRight: 7 }} /> Add your first document</label>
                    </>
                  )}
                </div>
              ) : messages.map((message) => (
                <article className={`message ${message.role}`} key={message.id}>
                  <div className="message-label">{message.role === "user" ? "You" : "DocChat"}</div>
                  <div className="message-bubble">{message.content || (message.pending ? "Thinking…" : STREAM_ERROR)}</div>
                  <SourceCards sources={message.sources} />
                </article>
              ))}
              <div ref={messagesEnd} />
            </div>

            <div className="composer-wrap">
              {recording && <div className="recording-note"><span className="recording">● Recording</span> · {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:{String(recordingSeconds % 60).padStart(2, "0")} / 00:30 · tap mic to finish</div>}
              <form className="composer" onSubmit={(event) => { event.preventDefault(); sendQuestion(); }}>
                <button className={`icon-button ${recording ? "recording" : ""}`} type="button" aria-label={recording ? "Stop recording" : "Record voice question"} disabled={sending || transcribing} onClick={() => recording ? recorder.current?.stop() : startRecording()}>
                  <Mic size={19} />
                </button>
                <textarea
                  aria-label="Your question"
                  placeholder={transcribing ? "Transcribing your voice…" : documents.length ? "Ask a question about your documents…" : "Upload a document to start chatting"}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      sendQuestion();
                    }
                  }}
                  disabled={!documents.length || sending || recording || transcribing}
                />
                <button className="send-button" type="submit" aria-label="Send question" disabled={sending}>
                  {transcribing ? <span className="recording">…</span> : <Send size={17} />}
                </button>
              </form>
              <div className="helper-text"><span>Answers only use your uploaded documents</span><span>Enter to send · Shift + Enter for a new line</span></div>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
