import { db } from "../index";
import { garments, activityLog } from "../schema";
import { eq, and, like, desc, SQLWrapper, sql } from "drizzle-orm";

export type Garment = typeof garments.$inferSelect;
export type NewGarment = typeof garments.$inferInsert;

function garmentFilterConditions(
  userId: string,
  filters?: { category?: string; status?: string; search?: string }
): SQLWrapper[] {
  const conditions: SQLWrapper[] = [eq(garments.userId, userId)];

  if (filters?.category) {
    conditions.push(eq(garments.category, filters.category));
  }
  if (filters?.status) {
    conditions.push(eq(garments.status, filters.status));
  }
  if (filters?.search) {
    conditions.push(like(garments.searchText, `%${filters.search}%`));
  }
  return conditions;
}

export const garmentsRepo = {
  /** Create a garment and log the activity. */
  create(garment: NewGarment) {
    const created = db.insert(garments).values(garment).returning().get();
    db.insert(activityLog).values({
      userId: garment.userId,
      type: "garment.created",
      refId: created.id,
      meta: JSON.stringify({ name: garment.name, category: garment.category }),
    });
    return created;
  },

  /** List garments for a user with optional filters. */
  list(userId: string, filters?: { category?: string; status?: string; search?: string }) {
    return db
      .select()
      .from(garments)
      .where(and(...garmentFilterConditions(userId, filters)))
      .orderBy(desc(garments.createdAt))
      .all();
  },

  /** List garments with the same filters, plus the total matching count. */
  listAndCount(
    userId: string,
    filters?: { category?: string; status?: string; search?: string }
  ) {
    const conditions = garmentFilterConditions(userId, filters);
    const rows = db
      .select()
      .from(garments)
      .where(and(...conditions))
      .orderBy(desc(garments.createdAt))
      .all();
    const totalRow = db
      .select({ count: sql`count(*)`.as("count") })
      .from(garments)
      .where(and(...conditions))
      .get();
    return { garments: rows, total: Number(totalRow?.count ?? 0) };
  },

  /** Get a single garment by id, verifying ownership. */
  get(id: string, userId: string) {
    return db
      .select()
      .from(garments)
      .where(and(eq(garments.id, id), eq(garments.userId, userId)))
      .get();
  },

  /** Update garment metadata. */
  update(id: string, userId: string, patch: Partial<NewGarment>) {
    return db
      .update(garments)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(garments.id, id), eq(garments.userId, userId)))
      .returning()
      .get();
  },

  /** Archive a garment (soft delete). */
  archive(id: string, userId: string) {
    return this.update(id, userId, { status: "archived" });
  },
};
