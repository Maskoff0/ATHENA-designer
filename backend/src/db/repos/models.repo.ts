import { db } from "../index";
import { models, activityLog } from "../schema";
import { eq, and, desc, SQLWrapper } from "drizzle-orm";

export type Model = typeof models.$inferSelect;
export type NewModel = typeof models.$inferInsert;

export const modelsRepo = {
  /** Create a model and log the activity. */
  create(model: NewModel) {
    const created = db.insert(models).values(model).returning().get();
    db.insert(activityLog).values({
      userId: model.userId,
      type: "model.created",
      refId: created.id,
      meta: JSON.stringify({ name: model.name, status: model.status }),
    });
    return created;
  },

  /** List models for a user. */
  list(userId: string, onlyUsable = false) {
    const conditions: SQLWrapper[] = [eq(models.userId, userId)];

    if (onlyUsable) {
      conditions.push(eq(models.status, "active"), eq(models.isAdult, true));
    }

    return db
      .select()
      .from(models)
      .where(and(...conditions))
      .orderBy(desc(models.createdAt))
      .all();
  },

  /** Get a single model by id, verifying ownership. */
  get(id: string, userId: string) {
    return db
      .select()
      .from(models)
      .where(and(eq(models.id, id), eq(models.userId, userId)))
      .get();
  },

  /** Update model metadata. */
  update(id: string, userId: string, patch: Partial<NewModel>) {
    return db
      .update(models)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(models.id, id), eq(models.userId, userId)))
      .returning()
      .get();
  },

  /** Confirm consent for a model. */
  confirmConsent(
    id: string,
    userId: string,
    consent: {
      isAdult: boolean;
      consentConfirmedAt: number;
      consentConfirmedBy?: string;
      consentScope?: string;
      consentExpiresAt?: number;
    }
  ) {
    return db
      .update(models)
      .set({
        isAdult: consent.isAdult,
        consentConfirmedAt: new Date(consent.consentConfirmedAt),
        consentConfirmedBy: consent.consentConfirmedBy ?? null,
        consentScope: consent.consentScope ?? null,
        consentExpiresAt: consent.consentExpiresAt ? new Date(consent.consentExpiresAt) : null,
        status: "active",
        updatedAt: new Date(),
      })
      .where(and(eq(models.id, id), eq(models.userId, userId)))
      .returning()
      .get();
  },

  /** Revoke consent — marks model unusable. */
  revokeConsent(id: string, userId: string) {
    return db
      .update(models)
      .set({
        isAdult: false,
        consentConfirmedAt: null,
        status: "needs_new_photo",
        updatedAt: new Date(),
      })
      .where(and(eq(models.id, id), eq(models.userId, userId)))
      .returning()
      .get();
  },

  /** Archive a model (soft delete). */
  archive(id: string, userId: string) {
    return db
      .update(models)
      .set({ status: "archived", updatedAt: new Date() })
      .where(and(eq(models.id, id), eq(models.userId, userId)))
      .returning()
      .get();
  },

  /** Check if a model is usable (consent valid, adult, active). */
  isUsable(model: Model): boolean {
    const now = new Date().getTime();
    return (
      model.status === "active" &&
      model.isAdult === true &&
      model.consentConfirmedAt !== null &&
      (model.consentExpiresAt === null || model.consentExpiresAt.getTime() > now)
    );
  },
};
