/*
 * Migration: init
 * Created: 2026-12-21
 */

PRAGMA foreign_keys = OFF;

-- users
CREATE TABLE IF NOT EXISTS "users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL UNIQUE,
	"name" text,
	"settings" text NOT NULL DEFAULT '{"lowCreditThreshold":5,"autoApproveCredits":2}',
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
);

-- garments
CREATE TABLE IF NOT EXISTS "garments" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category" text NOT NULL,
	"colors" text NOT NULL DEFAULT '[]',
	"tags" text NOT NULL DEFAULT '[]',
	"season" text,
	"collection" text,
	"status" text NOT NULL DEFAULT 'draft',
	"image_key" text NOT NULL,
	"original_key" text NOT NULL,
	"thumb_key" text NOT NULL,
	"image_kind" text NOT NULL DEFAULT 'flat_lay',
	"search_text" text NOT NULL DEFAULT '',
	"ai_tagged" integer NOT NULL DEFAULT 0,
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	"updated_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade
);

-- models
CREATE TABLE IF NOT EXISTS "models" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"notes" text,
	"size_label" text,
	"height_cm" integer,
	"body_type" text,
	"skin_tone" text,
	"tags" text NOT NULL DEFAULT '[]',
	"image_key" text NOT NULL,
	"original_key" text NOT NULL,
	"thumb_key" text NOT NULL,
	"quality_score" real,
	"quality_report" text,
	"is_adult" integer NOT NULL DEFAULT 0,
	"consent_confirmed_at" integer,
	"consent_confirmed_by" text,
	"release_doc_key" text,
	"consent_scope" text,
	"consent_expires_at" integer,
	"status" text NOT NULL DEFAULT 'active',
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	"updated_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade
);

-- batches
CREATE TABLE IF NOT EXISTS "batches" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"label" text,
	"total" integer NOT NULL,
	"source" text NOT NULL,
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade
);

-- tryons
CREATE TABLE IF NOT EXISTS "tryons" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"garment_id" text NOT NULL,
	"model_id" text NOT NULL,
	"batch_id" text,
	"conversation_id" text,
	"source" text NOT NULL,
	"status" text NOT NULL DEFAULT 'queued',
	"idempotency_key" text NOT NULL,
	"provider_tryon_id" text,
	"attempts" integer NOT NULL DEFAULT 0,
	"next_poll_at" integer,
	"next_attempt_at" integer,
	"poll_started_at" integer,
	"garment_title" text NOT NULL,
	"garment_image_key" text NOT NULL,
	"model_image_key" text NOT NULL,
	"result_key" text,
	"result_thumb_key" text,
	"error_code" text,
	"error_message" text,
	"credits_charged" integer NOT NULL DEFAULT 0,
	"rating" integer,
	"favorite" integer NOT NULL DEFAULT 0,
	"note" text,
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
	"started_at" integer,
	"completed_at" integer,
	FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade,
	FOREIGN KEY ("garment_id") REFERENCES "garments"("id"),
	FOREIGN KEY ("model_id") REFERENCES "models"("id"),
	FOREIGN KEY ("batch_id") REFERENCES "batches"("id")
);

-- provider_image_cache
CREATE TABLE IF NOT EXISTS "provider_image_cache" (
	"id" text PRIMARY KEY NOT NULL,
	"storage_key" text NOT NULL,
	"provider_image_id" text NOT NULL,
	"expires_at" integer NOT NULL
);

-- activity_log
CREATE TABLE IF NOT EXISTS "activity_log" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"ref_id" text,
	"meta" text,
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
);

-- indexes
CREATE INDEX IF NOT EXISTS "garments_user_idx" ON "garments" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "garments_category_idx" ON "garments" ("user_id", "category");
CREATE INDEX IF NOT EXISTS "models_user_idx" ON "models" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "tryons_user_created_idx" ON "tryons" ("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "tryons_queue_idx" ON "tryons" ("status", "next_attempt_at");
CREATE INDEX IF NOT EXISTS "tryons_poll_idx" ON "tryons" ("status", "next_poll_at");
CREATE INDEX IF NOT EXISTS "tryons_garment_idx" ON "tryons" ("garment_id");
CREATE INDEX IF NOT EXISTS "tryons_model_idx" ON "tryons" ("model_id");
CREATE INDEX IF NOT EXISTS "pic_storage_key_idx" ON "provider_image_cache" ("storage_key");
CREATE INDEX IF NOT EXISTS "activity_user_idx" ON "activity_log" ("user_id", "created_at");

PRAGMA foreign_keys = ON;

-- Drizzle meta table
CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
	"id" integer PRIMARY KEY NOT NULL,
	"hash" text NOT NULL,
	"created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
);
