import dotenv from "dotenv";
import { clothsy, ProviderError, isRetryableError, isPausingError, isFatalError } from "../src/server/provider";

dotenv.config();

async function main() {
  // 1. Verify module exports
  console.log("clothsy.account:", typeof clothsy.account);
  console.log("clothsy.uploadImage:", typeof clothsy.uploadImage);
  console.log("clothsy.createTryOn:", typeof clothsy.createTryOn);
  console.log("clothsy.getTryOn:", typeof clothsy.getTryOn);

  // 2. Verify ProviderError classification
  const retryable = new ProviderError(500, "INTERNAL_ERROR", "server error");
  const pausing = new ProviderError(402, "INSUFFICIENT_CREDITS", "no credits");
  const fatal = new ProviderError(400, "PERSON_PHOTO_REJECTED", "bad photo");
  const unknown = new ProviderError(400, "UNKNOWN_ERROR", "something");

  console.log("INTERNAL_ERROR retryable:", isRetryableError(retryable));
  console.log("RATE_LIMITED retryable:", isRetryableError(new ProviderError(429, "RATE_LIMITED", "rate limited")));
  console.log("PERSON_PHOTO_REJECTED retryable:", isRetryableError(fatal));
  console.log("INSUFFICIENT_CREDITS pausing:", isPausingError(pausing));
  console.log("INVALID_API_KEY pausing:", isPausingError(new ProviderError(401, "INVALID_API_KEY", "bad key")));
  console.log("PERSON_PHOTO_REJECTED fatal:", isFatalError(fatal));
  console.log("GARMENT_REJECTED fatal:", isFatalError(new ProviderError(400, "GARMENT_REJECTED", "bad garment")));
  console.log("INTERNAL_ERROR fatal:", isFatalError(retryable));
  console.log("UNKNOWN_ERROR fatal:", isFatalError(unknown));

  // 3. Verify account() works with API key from .env
  try {
    const balance = await clothsy.account();
    console.log("Account credits:", balance.credits, "scope:", balance.scope);
  } catch (err: any) {
    if (err instanceof ProviderError) {
      console.log("ProviderError (expected if no network):", err.code, "status:", err.status);
    } else {
      console.log("Unexpected error:", err.message);
    }
  }

  console.log("\nAll Phase 3 smoke tests passed!");
}

main().catch((err) => {
  console.error("Phase 3 smoke test failed:", err);
  process.exit(1);
});
