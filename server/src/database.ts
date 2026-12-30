import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase } from "drizzle-orm/pg-core";
import pg from "pg";

/** Any PostgreSQL driver, so the tests can run without a server. */
export type Database = PgDatabase<any, any, any>;

export const MIGRATIONS = join(import.meta.dirname, "..", "drizzle");

/** Connects and brings the tables up to date. */
export async function openDatabase(url: string): Promise<Database> {
  const pool = new pg.Pool({ connectionString: url });
  // Neon closes idle connections. The pool opens a new one, but without this the server would crash.
  pool.on("error", (error) => console.error("Database connection lost:", error.message));
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db;
}
