import * as cache from "./cache.js";
import { config } from "./config.js";
import { decay } from "./scoring.js";
import { topTrending } from "./store.js";

export async function getTrending(limit: number): Promise<{ term: string; score: number }[]> {
  const cacheKey = `trending:${limit}`;
  const cached = await cache.getRaw(cacheKey);
  if (cached !== null) {
    try {
      return JSON.parse(cached);
    } catch {
      void 0;
    }
  }

  const rows = await topTrending(Math.max(100, limit * 5));
  const ranked = rows
    .map((r) => ({ term: r.term, score: round(decay(r.trend, r.ageSeconds), 4) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  await cache.setRaw(cacheKey, JSON.stringify(ranked), config.ttlTrend);
  return ranked;
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
