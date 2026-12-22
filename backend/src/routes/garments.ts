import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { authMiddleware } from "../middleware/auth";
import { garmentsRepo } from "../db/repos/garments.repo";
import { uploadImagePipeline } from "../server/images";
import { storage } from "../server/storage";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

/** Validation schema for garment creation/update. */
const garmentSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().optional(),
  category: z.enum([
    "dress", "top", "bottom", "outerwear", "jumpsuit", "skirt", "knitwear", "other",
  ]),
  colors: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  season: z.string().optional(),
  collection: z.string().optional(),
  status: z.enum(["draft", "final", "archived"]).optional(),
  imageKind: z.enum(["flat_lay", "mannequin", "worn", "sketch", "render"]).optional(),
});

/** GET /api/garments — list with optional filters. */
router.get("/", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const filters = {
    category: req.query.category as string | undefined,
    status: req.query.status as string | undefined,
    search: req.query.search as string | undefined,
  };
  const garments = garmentsRepo.list(userId, filters);
  res.json({ garments });
});

/** POST /api/garments — upload a new garment. */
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

    // Validate fields from form body
    const parsed = garmentSchema.safeParse({
      name: req.body.name,
      description: req.body.description,
      category: req.body.category,
      colors: req.body.colors ? JSON.parse(req.body.colors as string) : [],
      tags: req.body.tags ? JSON.parse(req.body.tags as string) : [],
      season: req.body.season,
      collection: req.body.collection,
      imageKind: req.body.imageKind,
    });

    if (!parsed.success) {
      res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;

    try {
      // Generate id first so storage keys are correct
      const { randomUUID } = await import("node:crypto");
      const garmentId = randomUUID();

      const result = await uploadImagePipeline({
        buffer: file.buffer,
        userId,
        type: "garments",
        id: garmentId,
        originalContentType: file.mimetype,
      });

      const garment = garmentsRepo.create({
        id: garmentId,
        userId,
        name: data.name,
        description: data.description ?? null,
        category: data.category,
        colors: JSON.stringify(data.colors ?? []),
        tags: JSON.stringify(data.tags ?? []),
        season: data.season ?? null,
        collection: data.collection ?? null,
        status: data.status ?? "draft",
        imageKey: result.providerKey,
        originalKey: result.originalKey,
        thumbKey: result.thumbKey,
        imageKind: data.imageKind ?? "flat_lay",
        searchText: [
          data.name,
          data.description ?? "",
          data.category,
          (data.colors ?? []).join(" "),
          (data.tags ?? []).join(" "),
          data.season ?? "",
          data.collection ?? "",
        ]
          .join(" ")
          .toLowerCase(),
      });

      res.status(201).json({ garment });
    } catch (err: any) {
      res.status(500).json({ error: err.message ?? "Upload failed" });
    }
  }
);

/** GET /api/garments/:id — garment details. */
router.get("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const garment = garmentsRepo.get(req.params.id, userId);
  if (!garment) {
    res.status(404).json({ error: "Garment not found" });
    return;
  }
  res.json({ garment });
});

/** PATCH /api/garments/:id — update metadata. */
router.patch("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  const parsed = garmentSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid fields", details: parsed.error.flatten() });
    return;
  }

  try {
    const garment = garmentsRepo.get(req.params.id, userId);
    if (!garment) {
      res.status(404).json({ error: "Garment not found" });
      return;
    }

    const updateData: Record<string, unknown> = { ...parsed.data };
    if (updateData.colors) updateData.colors = JSON.stringify(updateData.colors);
    if (updateData.tags) updateData.tags = JSON.stringify(updateData.tags);

    const updated = garmentsRepo.update(req.params.id, userId, updateData as any);
    res.json({ garment: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Update failed" });
  }
});

/** DELETE /api/garments/:id — archive (soft delete). */
router.delete("/:id", authMiddleware, (req, res) => {
  const userId = req.userId!;
  try {
    const garment = garmentsRepo.archive(req.params.id, userId);
    if (!garment) {
      res.status(404).json({ error: "Garment not found" });
      return;
    }
    res.json({ garment });
  } catch (err: any) {
    res.status(500).json({ error: err.message ?? "Archive failed" });
  }
});

export default router;
