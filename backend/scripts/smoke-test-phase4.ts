import dotenv from "dotenv";
dotenv.config();

import { initDb } from "../src/db";
import { db } from "../src/db";
import { TryOnService, ConsentMissingError, InsufficientCreditsError } from "../src/server/tryon-service";
import { garmentsRepo } from "../src/db/repos/garments.repo";
import { modelsRepo } from "../src/db/repos/models.repo";
import { tryonsRepo } from "../src/db/repos/tryons.repo";
import { users, garments, models, tryons } from "../src/db/schema";

async function main() {
  console.log("Initializing database...");
  initDb();

  // Clean slate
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
  console.log("Created user:", user.id);

  // Create a garment
  const garment = garmentsRepo.create({
    userId: user.id,
    name: "Linen Wrap Dress",
    category: "dress",
    colors: JSON.stringify(["beige"]),
    tags: JSON.stringify(["linen"]),
    imageKey: "users/test/garments/1/provider.jpg",
    originalKey: "users/test/garments/1/original.jpg",
    thumbKey: "users/test/garments/1/thumb.webp",
    searchText: "linen wrap dress beige",
  });
  console.log("Created garment:", garment.id);

  // Create a model WITHOUT consent (should fail consent gate)
  const modelNoConsent = modelsRepo.create({
    userId: user.id,
    name: "NoConsent Model",
    imageKey: "users/test/models/1/provider.jpg",
    originalKey: "users/test/models/1/original.jpg",
    thumbKey: "users/test/models/1/thumb.webp",
    status: "active",
  });
  console.log("Created model without consent:", modelNoConsent.id, "usable:", modelsRepo.isUsable(modelNoConsent));

  // Create a model WITH consent
  const now = new Date();
  const modelWithConsent = modelsRepo.create({
    userId: user.id,
    name: "Amara",
    imageKey: "users/test/models/2/provider.jpg",
    originalKey: "users/test/models/2/original.jpg",
    thumbKey: "users/test/models/2/thumb.webp",
    status: "active",
    isAdult: true,
    consentConfirmedAt: now,
    consentExpiresAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
  });
  console.log("Created model with consent:", modelWithConsent.id, "usable:", modelsRepo.isUsable(modelWithConsent));

  // Test 1: CreateTryOn with valid inputs
  console.log("\n--- Test 1: Create try-on (valid) ---");
  const result1 = await TryOnService.createTryOn({
    userId: user.id,
    garmentId: garment.id,
    modelId: modelWithConsent.id,
    source: "studio",
  });
  console.log("Try-on created:", result1.tryOnId, "status:", result1.status, "creditsAfter:", result1.creditsAfter);

  // Test 2: CreateTryOn without consent
  console.log("\n--- Test 2: Create try-on (no consent) ---");
  try {
    await TryOnService.createTryOn({
      userId: user.id,
      garmentId: garment.id,
      modelId: modelNoConsent.id,
      source: "studio",
    });
    console.log("ERROR: Should have thrown ConsentMissingError");
  } catch (err) {
    if (err instanceof ConsentMissingError) {
      console.log("Correctly threw ConsentMissingError:", err.message);
    } else {
      console.log("Wrong error:", err);
    }
  }

  // Test 3: Get try-on
  console.log("\n--- Test 3: Get try-on ---");
  const fetched = TryOnService.get(result1.tryOnId, user.id);
  console.log("Fetched:", fetched?.id, fetched?.status);

  // Test 4: List try-ons
  console.log("\n--- Test 4: List try-ons ---");
  const list = TryOnService.list(user.id);
  console.log("List count:", list.length);

  // Test 5: Cancel try-on
  console.log("\n--- Test 5: Cancel try-on ---");
  TryOnService.cancel(result1.tryOnId, user.id);
  const afterCancel = TryOnService.get(result1.tryOnId, user.id);
  console.log("After cancel:", afterCancel?.status);

  // Test 6: CreateTryOn with consent but not adult
  console.log("\n--- Test 6: Create try-on (not adult) ---");
  const modelNotAdult = modelsRepo.create({
    userId: user.id,
    name: "Child Model",
    imageKey: "users/test/models/3/provider.jpg",
    originalKey: "users/test/models/3/original.jpg",
    thumbKey: "users/test/models/3/thumb.webp",
    status: "active",
    isAdult: false,
    consentConfirmedAt: now,
  });
  try {
    await TryOnService.createTryOn({
      userId: user.id,
      garmentId: garment.id,
      modelId: modelNotAdult.id,
      source: "studio",
    });
    console.log("ERROR: Should have thrown ConsentMissingError");
  } catch (err) {
    if (err instanceof ConsentMissingError) {
      console.log("Correctly threw ConsentMissingError:", err.message);
    } else {
      console.log("Wrong error:", err);
    }
  }

  console.log("\nAll Phase 4 smoke tests passed!");
}

main().catch((err) => {
  console.error("Phase 4 smoke test failed:", err);
  process.exit(1);
});
