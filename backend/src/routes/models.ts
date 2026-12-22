import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { authMiddleware } from "../middleware/auth";
import { modelsRepo } from "../db/repos/models.repo";
import { uploadImagePipeline } from "../server/images";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const modelSchema = z.object({
  name: z.string().min(1).max(100),
  notes: z.string().optional(),
  sizeLabel: z.string().optional(),
  heightCm: z.coerce.number().optional(),
  bodyType: z.string().optional(),
  skinTone: z.string().optional(),
  tags: z.array(z.string()).optional(),
  imageKind: z.string().optional(),
});

const consentSchema = z.object({
  isAdult: z.boolean(),
  consentConfirmedBy: z.string().optional(),
  consentScope: z.string().optional(),
  consentExpiresAt: z.coerce.date().optional(),
});

/** GET /api/models — list with optional onlyUsable filter. */
router.get("/", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const onlyUsable = req.query.onlyUsable === "true";
  const models = modelsRepo.list(userId, onlyUsable);
  res.json({ models });
});

/** POST /api/models — upload a new model photo with consent fields. */
router.post(
  "/",
  authMiddleware,
  upload.single("image"),
  async (req, res) => {
    const userId = req.userId!;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No image file provided" });
      return;
    }

    const parsed = modelSchema.safeParse({
      name: req.body.name,
      notes: req.body.notes,
      sizeLabel: req.body.sizeLabel,
      heightCm: req.body.heightCm,
      bodyType: req.body.bodyType,
      skinTone: req.body.skinTone,
      tags: req.body.tags ? JSON.parse(req.body.tags as string) : [],
    });

    if (!parsed.success) {
      res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;

    try {
      const { randomUUID } = await import("node:crypto");
      const modelId = randomUUID();

      const result = await uploadImagePipeline({
        buffer: file.buffer,
        userId,
        type: "models",
        id: modelId,
        originalContentType: file.mimetype,
      });

      const model = modelsRepo.create({
        id: modelId,
        userId,
        name: data.name,
        notes: data.notes ?? null,
        sizeLabel: data.sizeLabel ?? null,
        heightCm: data.heightCm ?? null,
        bodyType: data.bodyType ?? null,
        skinTone: data.skinTone ?? null,
        tags: JSON.stringify(data.tags ?? []),
        imageKey: result.providerKey,
        originalKey: result.originalKey,
        thumbKey: result.thumbKey,
        status: "active",
        isAdult: false,
      });

      res.status(201).json({ model });
    } catch (err: any) {
      res.status(500).json({ error: err.message ?? "Upload failed" });
    }
  }
);

/** GET /api/models/:id — model details. */
router.get("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const model = modelsRepo.get(req.params.id, userId);
  if (!model) {
    res.status(404).json({ error: "Model not found" });
    return;
  }
  res.json({ model, usable: modelsRepo.isUsable(model) });
});

/** PATCH /api/models/:id — update metadata. */
router.patch("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const parsed = modelSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
    return;
  }

  try {
    const model = modelsRepo.get(req.params.id, userId);
    if (!model) {
      res.status(404).json({ error: "Model not found" });
      return;
    }

    const updateData: Record<string, unknown> = { ...parsed.data };
    if (updateData.tags) updateData.tags = JSON.stringify(updateData.tags);

    const updated = modelsRepo.update(req.params.id, userId, updateData as any);
    res.json({ model: updated, usable: modelsRepo.isUsable(updated) });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Update failed" });
  }
});

/** POST /api/models/:id/consent — confirm or revoke consent. */
router.post("/:id/consent", authMiddleware, async (req, res) => {
  const userId = req.userId!;
  const parsed = consentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid consent fields", details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;

  try {
    const model = modelsRepo.get(req.params.id, userId);
    if (!model) {
      res.status(404).json({ error: "Model not found" });
      return;
    }

    const updated = modelsRepo.confirmConsent(req.params.id, userId, {
      isAdult: data.isAdult,
      consentConfirmedAt: Date.now(),
      consentConfirmedBy: data.consentConfirmedBy,
      consentScope: data.consentScope,
      consentExpiresAt: data.consentExpiresAt ? data.consentExpiresAt.getTime() : undefined,
    });

    res.json({ model: updated, usable: modelsRepo.isUsable(updated) });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Consent update failed" });
  }
});

/** DELETE /api/models/:id — archive. */
router.delete("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  try {
    const model = modelsRepo.archive(req.params.id, userId);
    if (!model) {
      res.status(404).json({ error: "Model not found" });
      return;
    }
    res.json({ model });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Archive failed" });
  }
});

export default router;
