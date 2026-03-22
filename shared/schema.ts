import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Leaderboard entries
export const leaderboardEntries = sqliteTable("leaderboard_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  score: real("score").notNull(),
  totalDrops: integer("total_drops").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  ipHash: text("ip_hash").notNull().default(""),
});

export const insertLeaderboardSchema = createInsertSchema(leaderboardEntries)
  .omit({ id: true, createdAt: true, updatedAt: true, ipHash: true })
  .extend({
    name: z.string().min(2).max(20).regex(/^[a-zA-Z0-9_\- ]+$/, "Name can only contain letters, numbers, spaces, hyphens and underscores"),
    score: z.number().positive().max(10_000_000),
    totalDrops: z.number().int().min(0),
  });

export type InsertLeaderboardEntry = z.infer<typeof insertLeaderboardSchema>;
export type LeaderboardEntry = typeof leaderboardEntries.$inferSelect;

// Rate limit table — tracks last submission per IP
export const rateLimits = sqliteTable("rate_limits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ipHash: text("ip_hash").notNull().unique(),
  lastSubmit: integer("last_submit", { mode: "timestamp" }).notNull(),
});
