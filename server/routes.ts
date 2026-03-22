import type { Express } from "express";
import type { Server } from "http";
import crypto from "crypto";
import { storage } from "./storage";
import { insertLeaderboardSchema } from "@shared/schema";

function hashIp(ip: string): string {
  return crypto.createHash("sha256").update(ip + "plinko-salt-2026").digest("hex").slice(0, 16);
}

function getClientIp(req: any): string {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}

// Plausibility check: score > 1000 * (100 + totalDrops) → reject
function isPlausible(score: number, totalDrops: number): boolean {
  return score <= 1000 * (100 + totalDrops);
}

export function registerRoutes(httpServer: Server, app: Express) {
  // GET /api/leaderboard — top 50
  app.get("/api/leaderboard", async (_req, res) => {
    try {
      const entries = await storage.getLeaderboard(50);
      res.json(entries.map((e, i) => ({
        rank: i + 1,
        id: e.id,
        name: e.name,
        score: e.score,
        totalDrops: e.totalDrops,
        date: e.updatedAt,
      })));
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch leaderboard" });
    }
  });

  // POST /api/leaderboard — submit / update score
  app.post("/api/leaderboard", async (req, res) => {
    const ip = getClientIp(req);
    const ipHash = hashIp(ip);

    // Rate limit: 1 submission per 60 seconds
    const lastSubmit = await storage.getLastSubmitTime(ipHash);
    if (lastSubmit) {
      const elapsed = Date.now() - lastSubmit.getTime();
      if (elapsed < 60_000) {
        const secsLeft = Math.ceil((60_000 - elapsed) / 1000);
        return res.status(429).json({ error: `Please wait ${secsLeft} seconds before submitting again.` });
      }
    }

    // Validate body
    const parsed = insertLeaderboardSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0]?.message || "Invalid data" });
    }

    const { name, score, totalDrops } = parsed.data;

    // Plausibility check
    if (!isPlausible(score, totalDrops)) {
      return res.status(400).json({ error: "Score seems implausible. Keep playing!" });
    }

    try {
      const entry = await storage.upsertScore(parsed.data, ipHash);
      await storage.setLastSubmitTime(ipHash);
      res.json({
        success: true,
        entry: {
          id: entry.id,
          name: entry.name,
          score: entry.score,
          totalDrops: entry.totalDrops,
          date: entry.updatedAt,
        },
      });
    } catch (err) {
      res.status(500).json({ error: "Failed to save score" });
    }
  });

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });
}
