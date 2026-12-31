import { Router } from "express";
import multer from "multer";

import { requireAuth } from "../middleware/auth.js";
import { transcribe } from "../services/aiClient.js";

export const transcribeRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
});
const acceptedAudioTypes = new Set(["audio/webm", "audio/ogg", "audio/wav", "audio/mp4"]);

transcribeRouter.post("/", requireAuth, upload.single("audio"), async (request, response, next) => {
  if (!request.file) return response.status(400).json({ error: "Record a voice question first." });
  if (!acceptedAudioTypes.has(request.file.mimetype)) {
    return response.status(400).json({ error: "Unsupported audio format. Please record again." });
  }
  try {
    const transcript = await transcribe(request.file);
    return response.json({ transcript });
  } catch (error) {
    return next(error);
  }
});
