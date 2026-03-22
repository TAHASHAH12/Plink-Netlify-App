import type { Handler, HandlerEvent } from "@netlify/functions";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq, desc } from "drizzle-orm";
import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import crypto from "crypto";

// ── Schema (inlined to keep function self-contained) ──────────────────────────
const leaderboardEntries = sqliteTable("leaderboard_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  score: real("score").notNull(),
  totalDrops: integer("total_drops").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  ipHash: text("ip_hash").notNull().default(""),
});

const rateLimits = sqliteTable("rate_limits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ipHash: text("ip_hash").notNull().unique(),
  lastSubmit: integer("last_submit", { mode: "timestamp" }).notNull(),
});

const insertLeaderboardSchema = createInsertSchema(leaderboardEntries)
  .omit({ id: true, createdAt: true, updatedAt: true, ipHash: true })
  .extend({
    name: z
      .string()
      .min(2)
      .max(20)
      .regex(
        /^[a-zA-Z0-9_\- ]+$/,
        "Name can only contain letters, numbers, spaces, hyphens and underscores"
      ),
    score: z.number().positive().max(10_000_000),
    totalDrops: z.number().int().min(0),
  });

// ── DB client (lazy singleton) ────────────────────────────────────────────────
let _db: ReturnType<typeof drizzle> | null = null;
let _client: ReturnType<typeof createClient> | null = null;

async function getDb() {
  if (_db) return _db;

  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url) throw new Error("TURSO_DATABASE_URL env var is not set");

  _client = createClient({ url, authToken });
  _db = drizzle(_client);

  // Auto-migrate
  await _client.execute(`
    CREATE TABLE IF NOT EXISTS leaderboard_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      score REAL NOT NULL,
      total_drops INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      ip_hash TEXT NOT NULL DEFAULT ''
    )
  `);
  await _client.execute(`
    CREATE TABLE IF NOT EXISTS rate_limits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip_hash TEXT NOT NULL UNIQUE,
      last_submit INTEGER NOT NULL
    )
  `);

  return _db;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function hashIp(ip: string): string {
  return crypto
    .createHash("sha256")
    .update(ip + "plinko-salt-2026")
    .digest("hex")
    .slice(0, 16);
}

function getClientIp(event: HandlerEvent): string {
  return (
    event.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    event.headers["client-ip"] ||
    "unknown"
  );
}

function isPlausible(score: number, totalDrops: number): boolean {
  return score <= 1000 * (100 + totalDrops);
}

function cors(body: string, statusCode = 200) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
    body,
  };
}

// ── Handler ───────────────────────────────────────────────────────────────────
export const handler: Handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === "OPTIONS") {
    return cors("", 204);
  }

  const db = await getDb();

  // GET — fetch leaderboard
  if (event.httpMethod === "GET") {
    try {
      const entries = await db
        .select()
        .from(leaderboardEntries)
        .orderBy(desc(leaderboardEntries.score))
        .limit(50);

      return cors(
        JSON.stringify(
          entries.map((e, i) => ({
            rank: i + 1,
            id: e.id,
            name: e.name,
            score: e.score,
            totalDrops: e.totalDrops,
            date: e.updatedAt,
          }))
        )
      );
    } catch (err) {
      return cors(JSON.stringify({ error: "Failed to fetch leaderboard" }), 500);
    }
  }

  // POST — submit score
  if (event.httpMethod === "POST") {
    const ip = getClientIp(event);
    const ipHash = hashIp(ip);

    // Rate limit: 1 submission per 60 seconds
    const rlRows = await db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.ipHash, ipHash))
      .limit(1);

    if (rlRows[0]) {
      const elapsed = Date.now() - rlRows[0].lastSubmit.getTime();
      if (elapsed < 60_000) {
        const secsLeft = Math.ceil((60_000 - elapsed) / 1000);
        return cors(
          JSON.stringify({ error: `Please wait ${secsLeft} seconds before submitting again.` }),
          429
        );
      }
    }

    // Parse body
    let body: unknown;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return cors(JSON.stringify({ error: "Invalid JSON" }), 400);
    }

    const parsed = insertLeaderboardSchema.safeParse(body);
    if (!parsed.success) {
      return cors(
        JSON.stringify({ error: parsed.error.errors[0]?.message || "Invalid data" }),
        400
      );
    }

    const { name, score, totalDrops } = parsed.data;

    if (!isPlausible(score, totalDrops)) {
      return cors(JSON.stringify({ error: "Score seems implausible. Keep playing!" }), 400);
    }

    try {
      const now = new Date();

      // Upsert: only update if new score is higher
      const existing = await db
        .select()
        .from(leaderboardEntries)
        .where(eq(leaderboardEntries.name, name))
        .limit(1)
        .then((r) => r[0] ?? null);

      let entry;
      if (existing) {
        if (score > existing.score) {
          await db
            .update(leaderboardEntries)
            .set({ score, totalDrops, updatedAt: now, ipHash })
            .where(eq(leaderboardEntries.id, existing.id));
          entry = { ...existing, score, totalDrops, updatedAt: now };
        } else {
          entry = existing;
        }
      } else {
        const inserted = await db
          .insert(leaderboardEntries)
          .values({ ...parsed.data, createdAt: now, updatedAt: now, ipHash })
          .returning();
        entry = inserted[0];
      }

      // Update rate limit
      if (rlRows[0]) {
        await db
          .update(rateLimits)
          .set({ lastSubmit: now })
          .where(eq(rateLimits.ipHash, ipHash));
      } else {
        await db.insert(rateLimits).values({ ipHash, lastSubmit: now });
      }

      return cors(
        JSON.stringify({
          success: true,
          entry: {
            id: entry.id,
            name: entry.name,
            score: entry.score,
            totalDrops: entry.totalDrops,
            date: entry.updatedAt,
          },
        })
      );
    } catch (err) {
      return cors(JSON.stringify({ error: "Failed to save score" }), 500);
    }
  }

  return cors(JSON.stringify({ error: "Method not allowed" }), 405);
};
