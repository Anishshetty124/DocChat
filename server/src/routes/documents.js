import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";

import { config } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import { Conversation } from "../models/Conversation.js";
import { Document } from "../models/Document.js";
import { indexDocument, purgeDocument } from "../services/aiClient.js";

export const documentsRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxFileBytes, files: 1 },
});
const allowedMimeTypes = new Set(["text/plain", "text/markdown"]);

documentsRouter.use(requireAuth);

documentsRouter.get("/", async (request, response, next) => {
  try {
    const documents = await Document.find({ userId: request.userId })
      .sort({ createdAt: -1 })
      .select("name size mimeType createdAt");
    return response.json({ documents });
  } catch (error) {
    return next(error);
  }
});

documentsRouter.post("/", upload.single("file"), async (request, response, next) => {
  if (!request.file) return response.status(400).json({ error: "Choose a .txt or .md file to upload." });
  const extension = request.file.originalname.split(".").pop()?.toLowerCase();
  const expectedMime = extension === "txt" ? "text/plain" : "text/markdown";
  if (!["txt", "md"].includes(extension) || !allowedMimeTypes.has(request.file.mimetype) ||
      (request.file.mimetype !== expectedMime && !(extension === "md" && request.file.mimetype === "text/plain"))) {
    return response.status(400).json({ error: "Only .txt and .md files with a text/plain or text/markdown MIME type are supported." });
  }

  const text = request.file.buffer.toString("utf8");
  if (!text.trim() || text.includes("\uFFFD") || text.includes("\0")) {
    return response.status(400).json({ error: "The file must contain readable UTF-8 text." });
  }

  const documentId = randomUUID();
  try {
    await indexDocument({
      userId: request.userId.toString(),
      documentId,
      name: request.file.originalname,
      text,
    });
    const document = await Document.create({
      _id: documentId,
      userId: request.userId,
      name: request.file.originalname,
      size: request.file.size,
      mimeType: request.file.mimetype,
    });
    return response.status(201).json({ document });
  } catch (error) {
    try {
      await purgeDocument(request.userId.toString(), documentId);
    } catch (purgeError) {
      console.error("Failed to remove vectors after upload error:", purgeError);
    }
    return next(error);
  }
});

documentsRouter.delete("/:documentId", async (request, response, next) => {
  const parsedId = z.string().uuid().safeParse(request.params.documentId);
  if (!parsedId.success) return response.status(400).json({ error: "Invalid document id." });
  try {
    const document = await Document.findOne({
      _id: parsedId.data,
      userId: request.userId,
    });
    if (!document) return response.status(404).json({ error: "Document not found." });

    // Keep metadata if the vector service is unavailable rather than claiming a partial delete.
    await purgeDocument(request.userId.toString(), document._id.toString());
    await Conversation.updateOne(
      { userId: request.userId },
      { $pull: { "messages.$[].sources": { documentId: document._id.toString() } } },
    );
    await Document.deleteOne({ _id: document._id, userId: request.userId });
    return response.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});
