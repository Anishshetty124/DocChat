import { Router } from "express";
import { z } from "zod";

import { requireAuth } from "../middleware/auth.js";
import { Conversation } from "../models/Conversation.js";
import { askStream } from "../services/aiClient.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.get("/", async (request, response, next) => {
  try {
    const conversation = await Conversation.findOne({ userId: request.userId }).lean();
    return response.json({ messages: conversation?.messages || [] });
  } catch (error) {
    return next(error);
  }
});

chatRouter.post("/ask", async (request, response, next) => {
  const parsed = z.object({ question: z.string().trim().min(1).max(4000) }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Enter a question up to 4,000 characters." });

  let upstream;
  try {
    upstream = await askStream(request.userId.toString(), parsed.data.question);
    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text();
      throw new Error(`AI answer request failed (${upstream.status}): ${detail}`);
    }
  } catch (error) {
    return next(error);
  }

  response.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let answer = "";
  let sources = [];

  function collectEvent(eventText) {
    const eventType = eventText.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const data = eventText.match(/^data:\s*(.+)$/m)?.[1];
    if (!data) return;
    try {
      const value = JSON.parse(data);
      if (eventType === "sources" && Array.isArray(value)) sources = value;
      else if (typeof value === "string") answer += value;
    } catch (error) {
      console.error("Could not parse AI stream event:", error);
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      pending += text;
      const events = pending.split("\n\n");
      pending = events.pop() || "";
      for (const event of events) collectEvent(event);
      if (!response.destroyed) response.write(text);
    }
    pending += decoder.decode();
    if (pending.trim()) collectEvent(pending);

    await Conversation.findOneAndUpdate(
      { userId: request.userId },
      {
        $push: {
          messages: {
            $each: [
              { role: "user", content: parsed.data.question },
              { role: "assistant", content: answer, sources },
            ],
            $slice: -100,
          },
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    console.error("Answer stream failed:", error);
    if (!response.destroyed) {
      response.write(`event: error\ndata: ${JSON.stringify("Answer stream interrupted. Please try again.")}\n\n`);
    }
  } finally {
    await reader.cancel().catch(() => {});
    if (!response.destroyed) response.end();
  }
});
