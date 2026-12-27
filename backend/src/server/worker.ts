import { randomUUID } from "node:crypto";
import { prepare } from "../db";
import { tryonsRepo } from "../db/repos/tryons.repo";
import { clothsy } from "../server/provider";
import { storage } from "../server/storage";
import { TokenBucket } from "./rate-limit";
import { eventBus } from "./events";
import {
  ProviderError,
  isRetryableError,
  isPausingError,
  isFatalError,
} from "../server/provider/errors";
import { normalizeForProvider, storeResultImage } from "../server/images";
import { TryOnService } from "./tryon-service";
import { logger } from "../logger";

/** Child logger bound to a specific try-on for structured observability. */
function tryonLog(tryonId: string, providerTryonId?: string) {
  return logger.child({ tryonId, providerTryonId });
}

/** Token buckets matching provider rate limits with headroom. */
const startBucket = new TokenBucket({ capacity: 10, refillPerMinute: 10 }); // provider limit 12/min
const pollBucket = new TokenBucket({ capacity: 50, refillPerMinute: 50 }); // provider limit 60/min

let running = false;
let paused = false;
let pauseReason: string | null = null;

const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [2_000, 8_000, 30_000];
const TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const POLL_INTERVAL_MS = 2_500;

/** Recover rows stuck in "submitting" on boot — re-queue with same idempotency key. */
function recoverStuckRows() {
  const stuck = prepare(
    "SELECT id, user_id, idempotency_key FROM tryons WHERE status = 'submitting'"
  )
    .all() as Array<{ id: string; user_id: string; idempotency_key: string }>;

  for (const row of stuck) {
    prepare(
      "UPDATE tryons SET status = 'queued', next_attempt_at = ? WHERE id = ?"
    )
    .run(new Date(), row.id);
    logger.info({ tryonId: row.id, userId: row.user_id }, "Recovered stuck try-on (submitting → queued)");
  }
}

/** Get a cached provider image id for a storage key, or null if missing/expired. */
function getCachedProviderImageId(storageKey: string): string | null {
  const row = prepare(
      "SELECT provider_image_id, expires_at FROM provider_image_cache WHERE storage_key = ?"
    )
    .get(storageKey) as { provider_image_id: string; expires_at: number } | undefined;

  if (!row) return null;
  if (row.expires_at <= Date.now()) return null;
  return row.provider_image_id;
}

/** Cache a provider image id for a storage key (expires in ~23h). */
function cacheProviderImageId(storageKey: string, providerImageId: string) {
  const expiresAt = Date.now() + 23 * 60 * 60 * 1000;
  prepare(
      `INSERT OR REPLACE INTO provider_image_cache (id, storage_key, provider_image_id, expires_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(randomUUID(), storageKey, providerImageId, expiresAt);
}

/** Process queued try-ons: upload images to provider, call POST /tryons. */
async function startQueued() {
  if (paused) return;

  const now = Date.now();
  const due = tryonsRepo.getQueued(now);

  for (const tryon of due) {
    if (!startBucket.consume()) {
      // No more start tokens this minute — stop, will retry next tick
      break;
    }

    try {
      const tlog = tryonLog(tryon.id);

      // Mark as submitting so crashes are recoverable
      tryonsRepo.updateStatus(tryon.id, {
        status: "submitting",
        attempts: (tryon.attempts ?? 0) + 1,
      });
      tlog.info({ attempts: (tryon.attempts ?? 0) + 1 }, "Try-on submitting");

      // Upload images if not cached
      const personImageId = getCachedProviderImageId(tryon.modelImageKey);
      const garmentImageId = getCachedProviderImageId(tryon.garmentImageKey);

      let finalPersonId = personImageId;
      let finalGarmentId = garmentImageId;

      if (!finalPersonId) {
        tlog.debug({ storageKey: tryon.modelImageKey }, "Uploading model image to provider");
        const modelBytes = await storage.get(tryon.modelImageKey);
        const { bytes, contentType } = await normalizeForProvider(modelBytes);
        const uploadResult = await clothsy.uploadImage(bytes, contentType);
        finalPersonId = uploadResult.id;
        cacheProviderImageId(tryon.modelImageKey, finalPersonId);
        tlog.debug({ providerImageId: finalPersonId }, "Model image uploaded");
      }

      if (!finalGarmentId) {
        tlog.debug({ storageKey: tryon.garmentImageKey }, "Uploading garment image to provider");
        const garmentBytes = await storage.get(tryon.garmentImageKey);
        const { bytes, contentType } = await normalizeForProvider(garmentBytes);
        const uploadResult = await clothsy.uploadImage(bytes, contentType);
        finalGarmentId = uploadResult.id;
        cacheProviderImageId(tryon.garmentImageKey, finalGarmentId);
        tlog.debug({ providerImageId: finalGarmentId }, "Garment image uploaded");
      }

      // Start the try-on with idempotency key
      tlog.info({ idempotencyKey: tryon.idempotencyKey }, "Creating try-on with provider");
      const result = await clothsy.createTryOn(
        {
          personImageId: finalPersonId!,
          garmentImageId: finalGarmentId!,
          title: tryon.garmentTitle,
        },
        tryon.idempotencyKey
      );

      // Store provider id and mark as pending
      tryonsRepo.updateStatus(tryon.id, {
        status: "pending",
        providerTryonId: result.id,
        nextPollAt: new Date(Date.now() + POLL_INTERVAL_MS),
        pollStartedAt: new Date(),
      });

      tlog.child({ providerTryonId: result.id }).info("Try-on started with provider");
      eventBus.emit({
        type: "tryon.updated",
        tryOnId: tryon.id,
        userId: tryon.userId,
        status: "pending",
      });
    } catch (err: any) {
      if (err instanceof ProviderError) {
        if (isPausingError(err)) {
          paused = true;
          pauseReason = err.code;
          logger.error({ code: err.code, message: err.message, status: err.status }, "Queue paused");
          return;
        }

        if (isFatalError(err)) {
          tryonsRepo.markFailed(tryon.id, err.code, err.message);
          tryonLog(tryon.id).error({ code: err.code, message: err.message }, "Try-on failed (fatal provider error)");
          eventBus.emit({
            type: "tryon.updated",
            tryOnId: tryon.id,
            userId: tryon.userId,
            status: "failed",
          });
          continue;
        }

        if (isRetryableError(err)) {
          const attempts = tryon.attempts ?? 0;
          if (attempts >= MAX_ATTEMPTS) {
            tryonsRepo.markFailed(tryon.id, err.code, err.message);
            tryonLog(tryon.id).error({ code: err.code, message: err.message, attempts }, "Try-on failed (max attempts)");
            eventBus.emit({
              type: "tryon.updated",
              tryOnId: tryon.id,
              userId: tryon.userId,
              status: "failed",
            });
            continue;
          }
          const backoff = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)];
          tryonsRepo.updateStatus(tryon.id, {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + backoff),
          });
          tryonLog(tryon.id).warn({ code: err.code, attempts, backoffMs: backoff }, "Retryable provider error, re-queuing");
          continue;
        }
      }

      // Unknown error — retry with backoff
      const attempts = tryon.attempts ?? 0;
      if (attempts >= MAX_ATTEMPTS) {
        tryonsRepo.markFailed(tryon.id, "UNKNOWN_ERROR", err?.message ?? String(err));
        tryonLog(tryon.id).error({ attempts, message: err?.message ?? String(err) }, "Try-on failed (unknown error, max attempts)");
        continue;
      }
      const backoff = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)];
      tryonsRepo.updateStatus(tryon.id, {
        status: "queued",
        nextAttemptAt: new Date(Date.now() + backoff),
      });
      tryonLog(tryon.id).warn({ attempts, backoffMs: backoff, message: err?.message ?? String(err) }, "Unknown error, re-queuing with backoff");
    }
  }
}

/** Process pending try-ons: poll GET /tryons/{id}, handle results. */
async function pollPending() {
  const now = Date.now();
  const due = tryonsRepo.getPending(now);

  for (const tryon of due) {
    if (!pollBucket.consume()) {
      break;
    }

    const tlog = tryonLog(tryon.id, tryon.providerTryonId ?? undefined);

    try {
      tlog.debug("Polling provider for try-on status");
      const result = await clothsy.getTryOn(tryon.providerTryonId!);

      if (result.status === "pending") {
        // Still processing — schedule next poll
        const nextPoll = now + POLL_INTERVAL_MS;
        tryonsRepo.updateStatus(tryon.id, { nextPollAt: new Date(nextPoll) });

        // Timeout check: pending > 5 minutes
        const startedAt = (tryon.pollStartedAt ?? tryon.createdAt).getTime();
        if (now - startedAt > TIMEOUT_MS) {
          tryonsRepo.markFailed(tryon.id, "TIMEOUT", "Taking longer than expected");
          tlog.warn("Try-on timed out after 5 minutes");
          eventBus.emit({
            type: "tryon.updated",
            tryOnId: tryon.id,
            userId: tryon.userId,
            status: "failed",
          });
        }
        continue;
      }

      if (result.status === "success") {
        // Download result immediately (resultUrl expires in 24h)
        tlog.info("Try-on succeeded, downloading result");
        const resultRes = await fetch(result.resultUrl!);
        if (!resultRes.ok) {
          throw new Error(`Failed to download result: HTTP ${resultRes.status}`);
        }
        const resultBytes = Buffer.from(await resultRes.arrayBuffer());

        // Store original bytes untouched (preserves AI label metadata)
        const { resultKey, thumbKey } = await storeResultImage({
          resultBytes,
          userId: tryon.userId,
          tryonId: tryon.id,
        });

        tryonsRepo.markSuccess(tryon.id, resultKey, thumbKey, 1);
        tlog.info({ resultKey, thumbKey, creditsCharged: 1 }, "Try-on completed successfully");
        eventBus.emit({
          type: "tryon.completed",
          tryOnId: tryon.id,
          userId: tryon.userId,
          status: "success",
          resultKey,
          thumbKey,
        });
        await TryOnService.getCredits({ fresh: true });
        continue;
      }

      if (result.status === "failed") {
        tryonsRepo.markFailed(
          tryon.id,
          "PROVIDER_FAILED",
          result.message ?? "Try-on failed"
        );
        tlog.error({ message: result.message }, "Try-on failed (provider)");
        eventBus.emit({
          type: "tryon.updated",
          tryOnId: tryon.id,
          userId: tryon.userId,
          status: "failed",
        });
        await TryOnService.getCredits({ fresh: true });
        continue;
      }
    } catch (err: any) {
      if (err instanceof ProviderError) {
        if (isPausingError(err)) {
          paused = true;
          pauseReason = err.code;
          logger.error({ code: err.code, message: err.message, status: err.status }, "Queue paused");
          return;
        }
        if (isRetryableError(err)) {
          const attempts = tryon.attempts ?? 0;
          if (attempts >= MAX_ATTEMPTS) {
            tryonsRepo.markFailed(tryon.id, err.code, err.message);
            tlog.error({ code: err.code, message: err.message, attempts }, "Try-on failed (max attempts)");
            continue;
          }
          const backoff = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)];
          tryonsRepo.updateStatus(tryon.id, {
            status: "queued",
            nextAttemptAt: new Date(Date.now() + backoff),
          });
          tlog.warn({ code: err.code, attempts, backoffMs: backoff }, "Retryable provider error, re-queuing");
          continue;
        }
        if (isFatalError(err)) {
          tryonsRepo.markFailed(tryon.id, err.code, err.message);
          tlog.error({ code: err.code, message: err.message }, "Try-on failed (fatal provider error)");
          continue;
        }
      }
      // Unknown error — log and leave pending for next poll
      logger.error({ tryonId: tryon.id, err: err?.message ?? String(err) }, "Poll error for try-on");
    }
  }
}

/** Refresh the cached credit balance periodically. */
async function maybeSnapshotCredits() {
  try {
    await TryOnService.getCredits({ fresh: true });
  } catch {
    // Ignore — cache will retry on next createTryOn
  }
}

/** Start the background worker loop. */
export function startWorker() {
  recoverStuckRows();

  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await startQueued();
      await pollPending();
      await maybeSnapshotCredits();
    } catch (err) {
      console.error("Worker loop error:", err);
    } finally {
      running = false;
    }
  }, 1000);

  console.log("Worker started");
}

/** Stop the worker (for testing/graceful shutdown). */
export function stopWorker() {
  running = false;
}

export { startBucket, pollBucket, paused, pauseReason };
