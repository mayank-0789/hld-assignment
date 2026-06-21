import Redis from "ioredis";
import { config, type Rank } from "./config.js";
import { stats } from "./stats.js";
import { Ring } from "./ring.js";

const nodes = new Map<string, Redis>();
export const ring = new Ring(config.ringVnodes);

const key = (prefix: string, rank: Rank) => `ac:${rank}:${prefix}`;

export async function init(): Promise<void> {
  for (const addr of config.cacheNodes) {
    const [host, port] = addr.split(":");
    const client = new Redis({ host, port: Number(port), lazyConnect: true });
    await client.connect();
    nodes.set(addr, client);
    ring.add(addr);
  }
}

export async function close(): Promise<void> {
  await Promise.all([...nodes.values()].map((c) => c.quit().catch(() => undefined)));
}

function jitter(ttl: number): number {
  const spread = ttl * config.ttlJitter;
  return Math.max(1, Math.round(ttl + (Math.random() * 2 - 1) * spread));
}

function nodeFor(k: string): { node: string; client: Redis } | null {
  const node = ring.locate(k);
  if (node === null) return null;
  return { node, client: nodes.get(node)! };
}

export async function getSuggestions(
  prefix: string,
  rank: Rank,
): Promise<{ hit: boolean; node: string | null; value: unknown[] | null }> {
  const target = nodeFor(prefix);
  if (!target) return { hit: false, node: null, value: null };
  const raw = await target.client.get(key(prefix, rank));
  if (raw === null) {
    stats.cacheMisses += 1;
    return { hit: false, node: target.node, value: null };
  }
  try {
    const value = JSON.parse(raw) as unknown[];
    stats.cacheHits += 1;
    return { hit: true, node: target.node, value };
  } catch {
    stats.cacheMisses += 1;
    return { hit: false, node: target.node, value: null };
  }
}

export async function setSuggestions(prefix: string, rank: Rank, value: unknown[], ttl: number): Promise<void> {
  const target = nodeFor(prefix);
  if (!target) return;
  await target.client.set(key(prefix, rank), JSON.stringify(value), "EX", jitter(ttl));
}

export async function getRaw(k: string): Promise<string | null> {
  return nodeFor(k)?.client.get(k) ?? null;
}

export async function setRaw(k: string, value: string, ttl: number): Promise<void> {
  const target = nodeFor(k);
  if (!target) return;
  await target.client.set(k, value, "EX", jitter(ttl));
}

export async function inspect(prefix: string, rank: Rank) {
  const detail = ring.inspect(prefix);
  const k = key(prefix, rank);
  let cached = false;
  if (detail.owner) cached = (await nodes.get(detail.owner)!.get(k)) !== null;
  return { ...detail, rank, redisKey: k, cached, state: cached ? "HIT" : "MISS" };
}
