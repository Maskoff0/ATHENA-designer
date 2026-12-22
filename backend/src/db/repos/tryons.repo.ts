import { db } from "../index";
import { tryons, activityLog } from "../schema";
import { eq, and, desc, sql, SQLWrapper } from "drizzle-orm";

export type TryOn = typeof tryons.$inferSelect;
export type NewTryOn = typeof tryons.$inferInsert;

export const tryonsRepo = {
  /** Create a new try-on row (status = queued). */
  create(tryon: NewTryOn) {
    const created = db.insert(tryons).values(tryon).returning().get();
    db.insert(activityLog).values({
      userId: tryon.userId,
      type: "tryon.created",
      refId: created.id,
      meta: JSON.stringify({
        garmentId: tryon.garmentId,
        modelId: tryon.modelId,
        source: tryon.source,
      }),
    });
    return created;
  },

  /** Get a single try-on by id, verifying ownership. */
  get(id: string, userId: string) {
    return db
      .select()
      .from(tryons)
      .where(and(eq(tryons.id, id), eq(tryons.userId, userId)))
      .get();
  },

  /** List try-ons for a user with optional filters. */
  list(userId: string, filters?: { status?: string; garmentId?: string; modelId?: string }) {
    const conditions: SQLWrapper[] = [eq(tryons.userId, userId)];

    if (filters?.status) {
      conditions.push(eq(tryons.status, filters.status));
    }
    if (filters?.garmentId) {
      conditions.push(eq(tryons.garmentId, filters.garmentId));
    }
    if (filters?.modelId) {
      conditions.push(eq(tryons.modelId, filters.modelId));
    }

    return db
      .select()
      .from(tryons)
      .where(and(...conditions))
      .orderBy(desc(tryons.createdAt))
      .all();
  },

  /** Get queued try-ons whose next attempt is due (for the worker). */
  getQueued(dueBefore: number) {
    return db
      .select()
      .from(tryons)
      .where(
        and(eq(tryons.status, "queued"), sql`${tryons.nextAttemptAt} <= ${dueBefore}`)
      )
      .orderBy(tryons.createdAt)
      .all();
  },

  /** Get pending try-ons whose next poll is due (for the worker). */
  getPending(dueBefore: number) {
    return db
      .select()
      .from(tryons)
      .where(
        and(eq(tryons.status, "pending"), sql`${tryons.nextPollAt} <= ${dueBefore}`)
      )
      .orderBy(tryons.createdAt)
      .all();
  },

  /** Update try-on status and related fields. */
  updateStatus(id: string, patch: Partial<NewTryOn>) {
    return db
      .update(tryons)
      .set(patch)
      .where(eq(tryons.id, id))
      .returning()
      .get();
  },

  /** Mark a try-on as success with result keys. */
  markSuccess(id: string, resultKey: string, resultThumbKey: string, creditsCharged: number) {
    return db
      .update(tryons)
      .set({
        status: "success",
        resultKey,
        resultThumbKey,
        creditsCharged,
        completedAt: new Date(),
      })
      .where(eq(tryons.id, id))
      .returning()
      .get();
  },

  /** Mark a try-on as failed. */
  markFailed(id: string, errorCode: string, errorMessage: string) {
    return db
      .update(tryons)
      .set({
        status: "failed",
        errorCode,
        errorMessage,
        creditsCharged: 0,
        completedAt: new Date(),
      })
      .where(eq(tryons.id, id))
      .returning()
      .get();
  },

  /** Mark a try-on as canceled. */
  markCanceled(id: string) {
    return db
      .update(tryons)
      .set({ status: "canceled", completedAt: new Date() })
      .where(eq(tryons.id, id))
      .returning()
      .get();
  },

  /** Count try-ons by status for a user (dashboard widgets). */
  countByStatus(userId: string, status: string) {
    return db
      .select({ count: sql`count(*)`.as("count") })
      .from(tryons)
      .where(and(eq(tryons.userId, userId), eq(tryons.status, status)))
      .get();
  },
};
