import { randomUUID } from "node:crypto";
import { tryonsRepo } from "../db/repos/tryons.repo";
import { garmentsRepo } from "../db/repos/garments.repo";
import { modelsRepo } from "../db/repos/models.repo";
import { clothsy } from "../server/provider";
import { eventBus } from "./events";
import { logger } from "../logger";

/** Thrown when consent is missing or expired for a model. */
export class ConsentMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConsentMissingError";
  }
}

/** Thrown when there are insufficient credits. */
export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

/** Cached credit balance with TTL. */
class CreditCache {
  private balance: number | null = null;
  private checkedAt: number | null = null;
  private readonly ttlMs = 60_000; // refresh if older than 60s

  async get(fresh = false): Promise<number> {
    const now = Date.now();
    if (!fresh && this.balance !== null && this.checkedAt !== null && now - this.checkedAt < this.ttlMs) {
      return this.balance;
    }

    try {
      const account = await clothsy.account();
      this.balance = account.credits;
      this.checkedAt = now;
      return this.balance;
    } catch (err) {
      if (this.balance !== null) {
        // Stale cache is better than nothing if provider is down
        return this.balance;
      }
      throw err;
    }
  }

  invalidate() {
    this.balance = null;
    this.checkedAt = null;
  }
}

const creditCache = new CreditCache();

/** Count try-ons currently queued or pending for a user (for credit preflight). */
function countActiveTryOns(userId: string): number {
  const queued = tryonsRepo.countByStatus(userId, "queued");
  const pending = tryonsRepo.countByStatus(userId, "pending");
  return (Number(queued?.count) ?? 0) + (Number(pending?.count) ?? 0);
}

/** Result of createTryOn. */
export interface CreateTryOnResult {
  tryOnId: string;
  status: "queued";
  creditCost: 1;
  creditsAfter: number;
}

/** TryOnService — the only place that creates/updates try-ons. */
export const TryOnService = {
  /** Create a single try-on. Runs preflight (consent + credit gates) before queueing. */
  async createTryOn({
    userId,
    garmentId,
    modelId,
    source,
    conversationId,
    batchId,
  }: {
    userId: string;
    garmentId: string;
    modelId: string;
    source: "chat" | "studio" | "api";
    conversationId?: string;
    batchId?: string;
  }): Promise<CreateTryOnResult> {
    const slog = logger.child({ userId, garmentId, modelId, source });

    // 1. Garment and model exist, belong to user, not archived
    const garment = garmentsRepo.get(garmentId, userId);
    if (!garment) {
      slog.warn("Garment not found");
      throw new Error(`Garment ${garmentId} not found`);
    }
    if (garment.status === "archived") {
      slog.warn({ garmentName: garment.name }, "Garment is archived");
      throw new Error(`Garment ${garment.name} is archived`);
    }

    const model = modelsRepo.get(modelId, userId);
    if (!model) {
      slog.warn("Model not found");
      throw new Error(`Model ${modelId} not found`);
    }
    if (model.status === "archived") {
      slog.warn({ modelName: model.name }, "Model is archived");
      throw new Error(`Model ${model.name} is archived`);
    }

    slog.info({ garmentName: garment.name, modelName: model.name }, "Preflight checks passed");

    // 2. Consent gate
    if (!modelsRepo.isUsable(model)) {
      let reason = "Consent not confirmed";
      if (!model.isAdult) reason = "Model is not confirmed as an adult";
      else if (!model.consentConfirmedAt) reason = "Consent has not been confirmed";
      else if (model.consentExpiresAt && model.consentExpiresAt.getTime() <= Date.now()) {
        reason = "Consent has expired";
      }
      slog.warn({ reason, modelId }, "Consent gate rejected");
      throw new ConsentMissingError(reason);
    }

    // 3. Credit gate: balance >= active try-ons + 1
    const activeCount = countActiveTryOns(userId);
    const balance = await creditCache.get();
    slog.info({ balance, activeCount, needed: activeCount + 1 }, "Credit gate check");
    if (balance < activeCount + 1) {
      slog.warn({ balance, activeCount, needed: activeCount + 1 }, "Insufficient credits");
      throw new InsufficientCreditsError(
        `Insufficient credits: ${balance} balance, ${activeCount} active try-ons, need ${activeCount + 1}`
      );
    }

    // 4. Create row as queued with idempotency key
    const idempotencyKey = randomUUID();
    const now = Date.now();
    const tryOn = tryonsRepo.create({
      userId,
      garmentId,
      modelId,
      batchId,
      conversationId,
      source,
      idempotencyKey,
      garmentTitle: garment.name,
      garmentImageKey: garment.imageKey,
      modelImageKey: model.imageKey,
      nextAttemptAt: new Date(now),
    });

    slog.info({ tryOnId: tryOn.id, idempotencyKey }, "Try-on created (queued)");
    eventBus.emit({
      type: "tryon.created",
      tryOnId: tryOn.id,
      userId,
      status: "queued",
    });

    // 6. Refresh credit cache
    creditCache.invalidate();

    return {
      tryOnId: tryOn.id,
      status: "queued",
      creditCost: 1,
      creditsAfter: balance - activeCount - 1,
    };
  },

  /** Cancel a try-on while queued. */
  cancel(tryonId: string, userId: string): void {
    const existing = tryonsRepo.get(tryonId, userId);
    if (!existing) {
      logger.warn({ tryonId, userId }, "Cancel failed: try-on not found");
      throw new Error(`Try-on ${tryonId} not found`);
    }
    if (existing.status !== "queued") {
      logger.warn({ tryonId, userId, status: existing.status }, "Cancel failed: try-on not queued");
      throw new Error(`Try-on ${tryonId} is not queued (status: ${existing.status})`);
    }
    tryonsRepo.markCanceled(tryonId);
    logger.info({ tryonId, userId }, "Try-on canceled");
    eventBus.emit({
      type: "tryon.updated",
      tryOnId: tryonId,
      userId,
      status: "canceled",
    });
  },

  /** Retry a failed try-on — creates a new row with a new idempotency key. */
  retry(tryonId: string, userId: string): Promise<CreateTryOnResult> {
    const existing = tryonsRepo.get(tryonId, userId);
    if (!existing) {
      logger.warn({ tryonId, userId }, "Retry failed: try-on not found");
      throw new Error(`Try-on ${tryonId} not found`);
    }
    if (existing.status !== "failed") {
      logger.warn({ tryonId, userId, status: existing.status }, "Retry failed: try-on not failed");
      throw new Error(`Try-on ${tryonId} is not failed (status: ${existing.status})`);
    }
    logger.info({ tryonId, userId, garmentId: existing.garmentId, modelId: existing.modelId }, "Retrying try-on");
    return this.createTryOn({
      userId,
      garmentId: existing.garmentId,
      modelId: existing.modelId,
      source: existing.source as "chat" | "studio" | "api",
      conversationId: existing.conversationId ?? undefined,
    });
  },

  /** Get a try-on by id (ownership verified). */
  get(tryonId: string, userId: string) {
    return tryonsRepo.get(tryonId, userId);
  },

  /** List try-ons for a user. */
  list(userId: string, filters?: { status?: string; garmentId?: string; modelId?: string }) {
    return tryonsRepo.list(userId, filters);
  },

  /** Get cached credit balance. */
  async getCredits({ fresh = false }: { fresh?: boolean } = {}) {
    const balance = await creditCache.get(fresh);
    return { balance, checkedAt: new Date() };
  },
};
