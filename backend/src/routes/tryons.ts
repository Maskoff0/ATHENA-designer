import { Router } from "express";
import { z } from "zod";
import { authMiddleware } from "../middleware/auth";
import { TryOnService, ConsentMissingError, InsufficientCreditsError } from "../server/tryon-service";
import { tryonsRepo } from "../db/repos/tryons.repo";

const router = Router();

const createTryOnSchema = z.object({
  garmentId: z.string().min(1),
  modelId: z.string().min(1),
});

const tryOnUpdateSchema = z.object({
  rating: z.coerce.number().min(1).max(5).optional(),
  favorite: z.boolean().optional(),
  note: z.string().optional(),
});

/** POST /api/tryons — create a single try-on. */
router.post("/", authMiddleware, async (req, res) => {
  const userId = req.userId!;
  const parsed = createTryOnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
    return;
  }

  try {
    const result = await TryOnService.createTryOn({
      userId,
      garmentId: parsed.data.garmentId,
      modelId: parsed.data.modelId,
      source: "studio",
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof ConsentMissingError) {
      res.status(403).json({ error: err.message, code: "CONSENT_MISSING" });
      return;
    }
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: err.message, code: "INSUFFICIENT_CREDITS" });
      return;
    }
    res.status(500).json({ error: err.message ?? "Try-on creation failed" });
  }
});

/** GET /api/tryons — list with optional filters. Supports ?ids= for polling fallback. */
router.get("/", authMiddleware, (req, res) => {
  const userId = req.userId!;

  // Support polling fallback: ?ids=id1,id2,id3
  const idsParam = req.query.ids as string | undefined;
  if (idsParam) {
    const ids = idsParam.split(",").filter(Boolean);
    const tryons = ids.map((id) => tryonsRepo.get(id, userId)).filter(Boolean);
    res.json({ tryons });
    return;
  }

  const filters = {
    status: req.query.status as string | undefined,
    garmentId: req.query.garmentId as string | undefined,
    modelId: req.query.modelId as string | undefined,
  };
  const tryons = tryonsRepo.list(userId, filters);
  res.json({ tryons });
});

/** GET /api/tryons/:id — try-on details. */
router.get("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const tryon = tryonsRepo.get(req.params.id, userId);
  if (!tryon) {
    res.status(404).json({ error: "Try-on not found" });
    return;
  }
  res.json({ tryon });
});

/** PATCH /api/tryons/:id — rating, favorite, note. */
router.patch("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const parsed = tryOnUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
    return;
  }

  try {
    const existing = tryonsRepo.get(req.params.id, userId);
    if (!existing) {
      res.status(404).json({ error: "Try-on not found" });
      return;
    }

    const updated = tryonsRepo.updateStatus(req.params.id, {
      rating: parsed.data.rating,
      favorite: parsed.data.favorite ? 1 : parsed.data.favorite === false ? 0 : undefined,
      note: parsed.data.note,
    } as any);

    res.json({ tryon: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Update failed" });
  }
});

/** POST /api/tryons/:id/cancel — cancel while queued. */
router.post("/:id/cancel", authMiddleware, async (req, res) => {
  const userId = req.userId!;
  try {
    TryOnService.cancel(req.params.id, userId);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message ?? "Cancel failed" });
  }
});

/** POST /api/tryons/:id/retry — retry a failed try-on. */
router.post("/:id/retry", authMiddleware, async (req, res) => {
  const userId = req.userId!;
  try {
    const result = await TryOnService.retry(req.params.id, userId);
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof ConsentMissingError) {
      res.status(403).json({ error: err.message, code: "CONSENT_MISSING" });
      return;
    }
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: err.message, code: "INSUFFICIENT_CREDITS" });
      return;
    }
    res.status(500).json({ error: err.message ?? "Retry failed" });
  }
});

export default router;
