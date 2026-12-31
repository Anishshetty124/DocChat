import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";

import { config } from "./config.js";
import { handleError, notFound } from "./middleware/errors.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";
import { transcribeRouter } from "./routes/transcribe.js";

const app = express();
app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: config.clientOrigin, credentials: true }));
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
const askLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
const transcribeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false });

app.get("/api/health", (request, response) => response.json({ status: "ok" }));
app.use("/api/auth", authLimiter, authRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/chat/ask", askLimiter);
app.use("/api/chat", chatRouter);
app.use("/api/transcribe", transcribeLimiter, transcribeRouter);
app.use(notFound);
app.use(handleError);

export default app;
