import { Router } from "express";
import { authMiddleware } from "../middleware/auth";
import { eventBus } from "../server/events";

const router = Router();

router.get("/", authMiddleware, (req, res) => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const unsubscribe = eventBus.onAll((event) => {
    if (event.userId === userId) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  });

  req.on("close", () => {
    unsubscribe();
    res.end();
  });

  req.on("error", () => {
    unsubscribe();
    res.end();
  });
});

export default router;
