import { Router } from "express";
import { authMiddleware } from "../middleware/auth";
import { tryonsRepo } from "../db/repos/tryons.repo";
import { garmentsRepo } from "../db/repos/garments.repo";
import { modelsRepo } from "../db/repos/models.repo";
import { TryOnService } from "../server/tryon-service";

const router = Router();

/** GET /api/dashboard — aggregated dashboard data. */
router.get("/", authMiddleware, async (req, res) => {
  const userId = req.userId!;

  // Credits
  const credits = await TryOnService.getCredits();

  // Try-on counts
  const total = tryonsRepo.list(userId).length;
  const successCount = tryonsRepo.countByStatus(userId, "success");
  const failedCount = tryonsRepo.countByStatus(userId, "failed");
  const queuedCount = tryonsRepo.countByStatus(userId, "queued");
  const pendingCount = tryonsRepo.countByStatus(userId, "pending");

  // Recent results (last 12 successful)
  const allTryons = tryonsRepo.list(userId);
  const recentResults = allTryons
    .filter((t) => t.status === "success")
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
    .slice(0, 12);

  // Garments never tried on
  const allGarments = garmentsRepo.list(userId);
  const triedOnGarmentIds = new Set(
    allTryons.filter((t) => t.status === "success").map((t) => t.garmentId)
  );
  const neverTriedOn = allGarments.filter((g) => !triedOnGarmentIds.has(g.id));

  // Models needing attention
  const allModels = modelsRepo.list(userId);
  const modelsNeedingAttention = allModels.filter((m) => !modelsRepo.isUsable(m));

  res.json({
    credits,
    stats: {
      total,
      success: Number(successCount?.count ?? 0),
      failed: Number(failedCount?.count ?? 0),
      queued: Number(queuedCount?.count ?? 0),
      pending: Number(pendingCount?.count ?? 0),
    },
    recentResults,
    neverTriedOn: neverTriedOn.slice(0, 10),
    modelsNeedingAttention,
  });
});

export default router;
