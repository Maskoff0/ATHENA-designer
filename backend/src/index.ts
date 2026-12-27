import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import { logger, requestLogger } from "./logger";
import { initDb } from "./db";
import { startWorker } from "./server/worker";
import garmentsRouter from "./routes/garments";
import modelsRouter from "./routes/models";
import tryonsRouter from "./routes/tryons";
import dashboardRouter from "./routes/dashboard";
import filesRouter from "./routes/files";
import chatRouter from "./routes/chat";
import eventsRouter from "./routes/events";

dotenv.config();

const PORT = process.env.PORT ?? 3001;

async function bootstrap() {
  if (!process.env.OPEN_ROUTER_API_KEY) {
    logger.error("OPEN_ROUTER_API_KEY is not configured");
    process.exit(1);
  }

  // Initialize SQLite + run migrations
  initDb();

  const app = express();

  // Middleware
  app.use(cors({ credentials: true, origin: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Request/response logger (must be before routes to capture start time)
  app.use(requestLogger);

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "clothsy-tryon-backend" });
  });

  // API routes (all require auth)
  app.use("/api/garments", garmentsRouter);
  app.use("/api/models", modelsRouter);
  app.use("/api/tryons", tryonsRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/files", filesRouter);
  app.use("/api/chat", chatRouter);
  app.use("/api/events", eventsRouter);

  // 404 handler
  app.use((_req, res) => {
    logger.warn({ url: _req.url, method: _req.method }, "route not found");
    res.status(404).json({ error: "Not found" });
  });

  // Error handler
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error({ err, url: _req.url, method: _req.method, userId: (_req as any).userId }, "unhandled error");
    res.status(err.status ?? 500).json({ error: err.message ?? "Internal server error" });
  });

  // Start the background worker (queue + poller)
  startWorker();

  app.listen(PORT, () => {
    logger.info({ port: PORT }, "Clothsy Try-On backend listening");
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, "Failed to bootstrap");
  process.exit(1);
});
