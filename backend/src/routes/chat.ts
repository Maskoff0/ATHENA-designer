import { Router } from "express";
import multer from "multer";
import { authMiddleware } from "../middleware/auth";
import { storage } from "../server/storage";
import { runAgent, type AgentMessage } from "../server/agent/openrouter";
import { tools } from "../server/agent/tools";
import { AGENT_SYSTEM_PROMPT } from "../server/agent/system-prompt";
import { logger } from "../logger";
import { randomUUID } from "node:crypto";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 10;
const hits = new Map<string, number[]>();

function rateLimitChat(req: any, res: any, next: any) {
  const key = req.ip ?? "unknown";
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= MAX_REQUESTS) {
    return res.status(429).json({ error: "Too many chat requests" });
  }
  arr.push(now);
  hits.set(key, arr);
  next();
}

router.post(
  "/",
  authMiddleware,
  rateLimitChat,
  upload.array("files"),
  async (req: any, res: any) => {
    try {
      const message = req.body?.message;
      if (typeof message !== "string" || message.trim().length === 0) {
        res.status(400).json({ error: "message is required" });
        return;
      }

      const userId = req.userId;
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const files = (req as any).files ?? [];
      const fileKeys: string[] = [];
      for (const file of files) {
        const fileKey = `tmp/${userId}/${randomUUID()}`;
        await storage.put(fileKey, file.buffer, file.mimetype || "application/octet-stream");
        fileKeys.push(fileKey);
      }

      let userContent = message;
      if (fileKeys.length > 0) {
        userContent += `\n\nThe user attached the following image file(s): ${fileKeys.join(", ")}.`;
      }

      const messages: AgentMessage[] = [
        { role: "system", content: AGENT_SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ];

      const events = await runAgent({
        messages,
        tools,
        userId,
        maxSteps: Number(process.env.MAX_CHAT_STEPS ?? 8),
      });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      for (const ev of events) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
      res.end();
    } catch (err: any) {
      logger.error({ err }, "chat failed");
      if (!res.headersSent) {
        res.status(500).json({ error: err?.message ?? "Chat failed" });
      } else {
        res.write(`data: ${JSON.stringify({ type: "error", error: err?.message ?? "Chat failed" })}\n\n`);
        res.end();
      }
    }
  }
);

export default router;
