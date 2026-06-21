import { config, type Rank } from "./config.js";

const LAMBDA = Math.LN2 / config.halfLifeSec;

export function decay(value: number, ageSeconds: number): number {
  return ageSeconds <= 0 ? value : value * Math.exp(-LAMBDA * ageSeconds);
}

export function blend(hits: number, trend: number): number {
  return config.weightPopularity * Math.log1p(hits) + config.weightRecency * trend;
}

export function score(rank: Rank, hits: number, trend: number): number {
  return rank === "popular" ? hits : blend(hits, trend);
}
