import express, { type NextFunction, type Request, type Response } from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";

import * as cache from "./cache.js";
import * as store from "./store.js";
import { config, type Rank } from "./config.js";
import { Trie } from "./trie.js";
import { WriteBuffer } from "./buffer.js";
import { getTrending } from "./trending.js";
import { stats } from "./stats.js";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

let trie = new Trie();
let buffer: WriteBuffer;
let rebuildTimer: NodeJS.Timeout;

async function buildTrie(): Promise<void> {
  const rows = await store.loadAll();
  const next = new Trie();
  next.build(rows);
  trie = next;
}

async function onFlush(window: Map<string, number>): Promise<void> {
  await store.flushWindow(window);
  trie.update(window);
}

function toRank(value: unknown): Rank {
  return value === "popular" || value === "recent" ? value : config.defaultRank;
}

const app = express();
app.use(express.json());
app.use("/static", express.static(publicDir));

app.get("/autocomplete", async (req, res) => {
  const started = performance.now();
  const rank = toRank(req.query.rank);
  const prefix = String(req.query.q ?? "").toLowerCase().trim();
  if (!prefix) {
    stats.recordLatency(performance.now() - started);
    res.json({ prefix, rank, source: "empty", suggestions: [] });
    return;
  }

  let node: string | null = null;
  try {
    const cached = await cache.getSuggestions(prefix, rank);
    node = cached.node;
    if (cached.hit) {
      stats.recordLatency(performance.now() - started);
      res.json({ prefix, rank, source: "cache", node, suggestions: cached.value });
      return;
    }
  } catch (err) {
    console.error("[cache read]", err);
  }

  const suggestions = trie.search(prefix, rank);
  cache.setSuggestions(prefix, rank, suggestions, config.ttlSuggest).catch(() => undefined);
  stats.recordLatency(performance.now() - started);
  res.json({ prefix, rank, source: "trie", node, suggestions });
});

app.post("/track", (req, res) => {
  buffer.add(String(req.body?.term ?? ""));
  res.json({ status: "recorded" });
});

app.get("/trending", async (req, res) => {
  const limit = Number(req.query.limit ?? 10);
  res.json({ trending: await getTrending(limit) });
});

app.get("/stats", (_req, res) => {
  res.json(stats.snapshot({
    trieSize: trie.size(),
    bufferPending: buffer.pending(),
    cacheNodes: config.cacheNodes,
  }));
});

app.get("/debug/routing", async (req, res) => {
  const rank = toRank(req.query.rank);
  const k = String(req.query.key ?? "").toLowerCase().trim();
  res.json(await cache.inspect(k, rank));
});

app.get("/debug/ring", (req, res) => {
  const sample = Number(req.query.sample ?? 2000);
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  const keys: string[] = [];
  for (let i = 0; i < sample; i++) {
    keys.push(alphabet[i % 26] + alphabet[Math.floor(i / 26) % 26] + alphabet[Math.floor(i / 676) % 26]);
  }
  res.json({
    nodes: config.cacheNodes,
    vnodesPerNode: config.ringVnodes,
    sampleSize: sample,
    distribution: cache.ring.spread(keys),
  });
});

app.get("/", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[request]", err);
  res.status(500).json({ error: "internal error" });
});

async function main(): Promise<void> {
  await store.connect();
  await store.migrate();
  await cache.init();
  await buildTrie();
  buffer = new WriteBuffer(onFlush);
  buffer.start();
  rebuildTimer = setInterval(() => void buildTrie(), config.trieRebuildMs);

  const server = app.listen(config.port, () => {
    console.log(`[up] :${config.port} — ${trie.size()} terms, cache=${config.cacheNodes.join(",")}`);
  });

  const shutdown = async () => {
    clearInterval(rebuildTimer);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await buffer.stop();
    await cache.close();
    await store.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
