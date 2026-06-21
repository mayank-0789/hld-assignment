import { config as loadEnv } from "dotenv";
import { z } from "zod";

loadEnv();

const num = (v: string | undefined, d: number) => (v === undefined ? d : Number(v));

const schema = z.object({
  pgHost: z.string(),
  pgPort: z.number().int(),
  pgUser: z.string(),
  pgPassword: z.string(),
  pgDb: z.string(),
  cacheNodes: z.array(z.string()).min(1),
  ringVnodes: z.number().int().positive(),
  ttlSuggest: z.number().int().positive(),
  ttlTrend: z.number().int().positive(),
  ttlJitter: z.number().min(0).max(1),
  flushSize: z.number().int().positive(),
  flushMs: z.number().int().positive(),
  topK: z.number().int().positive(),
  precomputeDepth: z.number().int().nonnegative(),
  trieRebuildMs: z.number().int().positive(),
  defaultRank: z.enum(["popular", "recent"]),
  weightPopularity: z.number(),
  weightRecency: z.number(),
  halfLifeSec: z.number().positive(),
  port: z.number().int(),
});

const e = process.env;

export const config = schema.parse({
  pgHost: e.PG_HOST ?? "localhost",
  pgPort: num(e.PG_PORT, 5434),
  pgUser: e.PG_USER ?? "autosuggest",
  pgPassword: e.PG_PASSWORD ?? "autosuggest",
  pgDb: e.PG_DB ?? "autosuggest",
  cacheNodes: (e.CACHE_NODES ?? "localhost:6400,localhost:6401,localhost:6402")
    .split(",").map((s) => s.trim()).filter(Boolean),
  ringVnodes: num(e.RING_VNODES, 512),
  ttlSuggest: num(e.TTL_SUGGEST, 45),
  ttlTrend: num(e.TTL_TREND, 8),
  ttlJitter: num(e.TTL_JITTER, 0.2),
  flushSize: num(e.FLUSH_SIZE, 500),
  flushMs: num(e.FLUSH_MS, 1000),
  topK: num(e.TOP_K, 10),
  precomputeDepth: num(e.PRECOMPUTE_DEPTH, 3),
  trieRebuildMs: num(e.TRIE_REBUILD_MS, 120000),
  defaultRank: (e.DEFAULT_RANK ?? "recent") as "popular" | "recent",
  weightPopularity: num(e.WEIGHT_POPULARITY, 1.0),
  weightRecency: num(e.WEIGHT_RECENCY, 2.0),
  halfLifeSec: num(e.HALF_LIFE_SEC, 3600),
  port: num(e.PORT, 8080),
});

export type Rank = "popular" | "recent";
