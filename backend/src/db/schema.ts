import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const pk = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const ts = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`);

/* ───────── users ───────── */
export const users = sqliteTable("users", {
  id: pk(),
  email: text("email").notNull().unique(),
  name: text("name"),
  settings: text("settings")
    .$type<{
      lowCreditThreshold: number;
      autoApproveCredits: number;
      defaultModelId?: string;
      theme?: "light" | "dark" | "system";
    }>()
    .notNull()
    .default(sql`'{"lowCreditThreshold":5,"autoApproveCredits":2}'`),
  createdAt: ts("created_at"),
});

/* ───────── wardrobe: garments ───────── */
export const garments = sqliteTable(
  "garments",
  {
    id: pk(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category").notNull(), // dress | top | bottom | outerwear | jumpsuit | skirt | knitwear | other
    colors: text("colors").notNull().default("[]"), // JSON string[]
    tags: text("tags").notNull().default("[]"), // JSON string[]
    season: text("season"),
    collection: text("collection"),
    status: text("status").notNull().default("draft"), // draft | final | archived
    imageKey: text("image_key").notNull(), // provider-ready rendition (<=3.5 MB)
    originalKey: text("original_key").notNull(), // untouched upload
    thumbKey: text("thumb_key").notNull(), // 400px webp
    imageKind: text("image_kind").notNull().default("flat_lay"), // flat_lay | mannequin | worn | sketch | render
    searchText: text("search_text").notNull().default(""), // denormalized for FTS5
    aiTagged: integer("ai_tagged", { mode: "boolean" }).notNull().default(false),
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
  },
  (t) => ({
    garmentsUserIdx: index("garments_user_idx").on(t.userId, t.status),
    garmentsCategoryIdx: index("garments_category_idx").on(t.userId, t.category),
  })
);

/* ───────── models ───────── */
export const models = sqliteTable(
  "models",
  {
    id: pk(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    notes: text("notes"),
    sizeLabel: text("size_label"),
    heightCm: integer("height_cm"),
    bodyType: text("body_type"),
    skinTone: text("skin_tone"),
    tags: text("tags").notNull().default("[]"), // JSON string[]
    imageKey: text("image_key").notNull(),
    originalKey: text("original_key").notNull(),
    thumbKey: text("thumb_key").notNull(),
    qualityScore: real("quality_score"),
    qualityReport: text("quality_report").$type<{
      fullLength?: boolean;
      facingCamera?: boolean;
      singlePerson?: boolean;
      resolutionOk?: boolean;
      backgroundClean?: boolean;
      warnings: string[];
    }>(),
    isAdult: integer("is_adult", { mode: "boolean" }).notNull().default(false),
    consentConfirmedAt: integer("consent_confirmed_at", { mode: "timestamp_ms" }),
    consentConfirmedBy: text("consent_confirmed_by"),
    releaseDocKey: text("release_doc_key"),
    consentScope: text("consent_scope"),
    consentExpiresAt: integer("consent_expires_at", { mode: "timestamp_ms" }),
    status: text("status").notNull().default("active"), // active | needs_new_photo | archived
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
  },
  (t) => ({
    modelsUserIdx: index("models_user_idx").on(t.userId, t.status),
  })
);

/* ───────── batches & try-ons ───────── */
export const batches = sqliteTable("batches", {
  id: pk(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  label: text("label"),
  total: integer("total").notNull(),
  source: text("source").notNull(), // chat | studio
  createdAt: ts("created_at"),
});

export const tryons = sqliteTable(
  "tryons",
  {
    id: pk(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    garmentId: text("garment_id")
      .notNull()
      .references(() => garments.id),
    modelId: text("model_id")
      .notNull()
      .references(() => models.id),
    batchId: text("batch_id").references(() => batches.id),
    conversationId: text("conversation_id"),
    source: text("source").notNull(), // chat | studio | api

    status: text("status").notNull().default("queued"), // queued | submitting | pending | success | failed | canceled
    idempotencyKey: text("idempotency_key").notNull(),
    providerTryonId: text("provider_tryon_id"),
    attempts: integer("attempts").notNull().default(0),
    nextPollAt: integer("next_poll_at", { mode: "timestamp_ms" }),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    pollStartedAt: integer("poll_started_at", { mode: "timestamp_ms" }),

    garmentTitle: text("garment_title").notNull(),
    garmentImageKey: text("garment_image_key").notNull(),
    modelImageKey: text("model_image_key").notNull(),

    resultKey: text("result_key"),
    resultThumbKey: text("result_thumb_key"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    creditsCharged: integer("credits_charged").notNull().default(0),

    rating: integer("rating"), // 1..5
    favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
    note: text("note"),

    createdAt: ts("created_at"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  },
  (t) => ({
    tryonsUserCreatedIdx: index("tryons_user_created_idx").on(t.userId, t.createdAt),
    tryonsQueueIdx: index("tryons_queue_idx").on(t.status, t.nextAttemptAt),
    tryonsPollIdx: index("tryons_poll_idx").on(t.status, t.nextPollAt),
    tryonsGarmentIdx: index("tryons_garment_idx").on(t.garmentId),
    tryonsModelIdx: index("tryons_model_idx").on(t.modelId),
  })
);

/* ───────── provider image cache (24h ids) ───────── */
export const providerImageCache = sqliteTable(
  "provider_image_cache",
  {
    id: pk(),
    storageKey: text("storage_key").notNull(),
    providerImageId: text("provider_image_id").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => ({
    picStorageKeyIdx: index("pic_storage_key_idx").on(t.storageKey),
  })
);

/* ───────── activity log ───────── */
export const activityLog = sqliteTable(
  "activity_log",
  {
    id: pk(),
    userId: text("user_id").notNull(),
    type: text("type").notNull(), // garment.created, model.consent_confirmed, tryon.success, …
    refId: text("ref_id"),
    meta: text("meta"), // JSON string
    createdAt: ts("created_at"),
  },
  (t) => ({
    activityUserIdx: index("activity_user_idx").on(t.userId, t.createdAt),
  })
);
