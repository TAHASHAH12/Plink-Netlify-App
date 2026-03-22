import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { eq, desc } from "drizzle-orm";
import {
  leaderboardEntries,
  rateLimits,
  type LeaderboardEntry,
  type InsertLeaderboardEntry,
} from "@shared/schema";

// Use a local file-based SQLite DB via libsql (pure JS, no native compilation needed)
const client = createClient({ url: "file:plinko.db" });
export const db = drizzle(client);

// Auto-migrate tables on startup
await client.execute(`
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
await client.execute(`
  CREATE TABLE IF NOT EXISTS rate_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip_hash TEXT NOT NULL UNIQUE,
    last_submit INTEGER NOT NULL
  )
`);

export interface IStorage {
  getLeaderboard(limit?: number): Promise<LeaderboardEntry[]>;
  upsertScore(data: InsertLeaderboardEntry, ipHash: string): Promise<LeaderboardEntry>;
  getLastSubmitTime(ipHash: string): Promise<Date | null>;
  setLastSubmitTime(ipHash: string): Promise<void>;
}

export const storage: IStorage = {
  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    return db
      .select()
      .from(leaderboardEntries)
      .orderBy(desc(leaderboardEntries.score))
      .limit(limit);
  },

  async upsertScore(data: InsertLeaderboardEntry, ipHash: string): Promise<LeaderboardEntry> {
    const now = new Date();
    const existing = await db
      .select()
      .from(leaderboardEntries)
      .where(eq(leaderboardEntries.name, data.name))
      .limit(1)
      .then((rows) => rows[0] ?? null);

    if (existing) {
      if (data.score > existing.score) {
        await db
          .update(leaderboardEntries)
          .set({ score: data.score, totalDrops: data.totalDrops, updatedAt: now, ipHash })
          .where(eq(leaderboardEntries.id, existing.id));
        return { ...existing, score: data.score, totalDrops: data.totalDrops, updatedAt: now };
      }
      return existing;
    }

    const inserted = await db
      .insert(leaderboardEntries)
      .values({ ...data, createdAt: now, updatedAt: now, ipHash })
      .returning();
    return inserted[0];
  },

  async getLastSubmitTime(ipHash: string): Promise<Date | null> {
    const rows = await db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.ipHash, ipHash))
      .limit(1);
    return rows[0] ? rows[0].lastSubmit : null;
  },

  async setLastSubmitTime(ipHash: string): Promise<void> {
    const now = new Date();
    const rows = await db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.ipHash, ipHash))
      .limit(1);
    if (rows[0]) {
      await db
        .update(rateLimits)
        .set({ lastSubmit: now })
        .where(eq(rateLimits.ipHash, ipHash));
    } else {
      await db.insert(rateLimits).values({ ipHash, lastSubmit: now });
    }
  },
};
