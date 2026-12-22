import { initDb } from "../src/db";
import { db } from "../src/db";
import { garmentsRepo } from "../src/db/repos";
import { modelsRepo } from "../src/db/repos";
import { tryonsRepo } from "../src/db/repos";
import { users, garments, models, tryons } from "../src/db/schema";
import { eq } from "drizzle-orm";

async function main() {
  console.log("Initializing database...");
  initDb();

  // Clean slate for test
  db.delete(tryons);
  db.delete(garments);
  db.delete(models);
  db.delete(users);

  // Create a user
  const user = db
    .insert(users)
    .values({ email: "designer@example.com", name: "Test Designer" })
    .returning()
    .get();
  console.log("Created user:", user.id, user.email);

  // Create a garment
  const garment = garmentsRepo.create({
    userId: user.id,
    name: "Linen Wrap Dress",
    description: "Lightweight linen wrap dress",
    category: "dress",
    colors: JSON.stringify(["beige", "white"]),
    tags: JSON.stringify(["linen", "summer"]),
    season: "SS27",
    collection: "Resort",
    status: "final",
    imageKey: "users/test/garments/1/provider.jpg",
    originalKey: "users/test/garments/1/original.jpg",
    thumbKey: "users/test/garments/1/thumb.webp",
    imageKind: "flat_lay",
    searchText: "linen wrap dress beige white summer resort",
  });
  console.log("Created garment:", garment.id, garment.name);

  // Create a model with consent
  const now = new Date();
  const model = modelsRepo.create({
    userId: user.id,
    name: "Amara",
    sizeLabel: "M",
    heightCm: 175,
    bodyType: "curvy",
    skinTone: "warm",
    tags: JSON.stringify(["warm skin tone", "curvy"]),
    imageKey: "users/test/models/1/provider.jpg",
    originalKey: "users/test/models/1/original.jpg",
    thumbKey: "users/test/models/1/thumb.webp",
    qualityScore: 0.92,
    qualityReport: JSON.stringify({
      fullLength: true,
      facingCamera: true,
      singlePerson: true,
      resolutionOk: true,
      backgroundClean: true,
      warnings: [],
    }),
    isAdult: true,
    consentConfirmedAt: now,
    consentConfirmedBy: "designer@example.com",
    consentScope: "internal previews + client presentations",
    consentExpiresAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000), // 1 year
    status: "active",
  });
  console.log("Created model:", model.id, model.name, "usable:", modelsRepo.isUsable(model));

  // List garments
  const userGarments = garmentsRepo.list(user.id);
  console.log("User garments:", userGarments.length);

  // List usable models
  const usableModels = modelsRepo.list(user.id, true);
  console.log("Usable models:", usableModels.length);

  // Create a try-on
  const tryon = tryonsRepo.create({
    userId: user.id,
    garmentId: garment.id,
    modelId: model.id,
    source: "studio",
    garmentTitle: garment.name,
    garmentImageKey: garment.imageKey,
    modelImageKey: model.imageKey,
    idempotencyKey: "test-idempotency-123",
    nextAttemptAt: now,
  });
  console.log("Created try-on:", tryon.id, tryon.status);

  // Get try-on
  const fetched = tryonsRepo.get(tryon.id, user.id);
  console.log("Fetched try-on:", fetched?.id, fetched?.status);

  // Count by status
  const queuedCount = tryonsRepo.countByStatus(user.id, "queued");
  console.log("Queued try-ons:", queuedCount);

  // Mark success
  tryonsRepo.markSuccess(tryon.id, "results/test/result.jpg", "results/test/thumb.webp", 1);
  const afterSuccess = tryonsRepo.get(tryon.id, user.id);
  console.log("After success:", afterSuccess?.status, "credits:", afterSuccess?.creditsCharged);

  console.log("\nAll smoke tests passed!");
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
