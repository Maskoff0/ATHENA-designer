import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

const file = process.env.DATABASE_PATH ?? "./data/app.db";
fs.mkdirSync(path.dirname(file), { recursive: true });

const sqlite = new Database(file);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 5000");
sqlite.pragma("synchronous = NORMAL");

export const db = drizzle(sqlite, { schema });

/** Prepare a raw SQL statement on the underlying SQLite connection. */
export function prepare(sql: string): any {
  return sqlite.prepare(sql);
}

/** Creates the DB on first run and applies pending migrations on every boot. */
export function initDb() {
  // Ensure migration tracking table exists
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS __drizzle_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hash TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);

  // Read and apply migration SQL files in order
  const migrationsDir = path.resolve("./drizzle");
  if (!fs.existsSync(migrationsDir)) {
    console.log("No migrations directory found");
    return;
  }

  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of migrationFiles) {
    const alreadyApplied = sqlite
      .prepare("SELECT 1 FROM __drizzle_migrations WHERE hash = ?")
      .get(file);

    if (alreadyApplied) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf-8");
    sqlite.exec(sql);

    sqlite
      .prepare("INSERT INTO __drizzle_migrations (hash) VALUES (?)")
      .run(file);

    console.log("Applied migration:", file);
  }
}
