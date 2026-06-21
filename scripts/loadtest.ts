const HOT = ["la", "he", "ru", "co", "sm", "mo", "ba", "ai", "ya", "de", "bu", "el", "wi"];
const LETTERS = "abcdefghijklmnopqrstuvwxyz";

interface Args {
  base: string;
  reads: number;
  writes: number;
  rank: string;
  concurrency: number;
}

function readArgs(argv: string[]): Args {
  const out: Args = { base: "http://localhost:8080", reads: 8000, writes: 20000, rank: "recent", concurrency: 20 };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--base": out.base = argv[++i]; break;
      case "--reads": out.reads = Number(argv[++i]); break;
      case "--writes": out.writes = Number(argv[++i]); break;
      case "--rank": out.rank = argv[++i]; break;
      case "--concurrency": out.concurrency = Number(argv[++i]); break;
    }
  }
  return out;
}

function zipfPrefix(): string {
  if (Math.random() < 0.8) return HOT[Math.floor(Math.random() * HOT.length)];
  const len = 2 + Math.floor(Math.random() * 3);
  let s = "";
  for (let i = 0; i < len; i++) s += LETTERS[Math.floor(Math.random() * 26)];
  return s;
}

function pct(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.round((p / 100) * (sorted.length - 1)));
  return Math.round(sorted[idx] * 1000) / 1000;
}

async function runReads(base: string, reads: number, rank: string): Promise<number[]> {
  const lat: number[] = [];
  for (let i = 0; i < reads; i++) {
    const t0 = performance.now();
    await fetch(`${base}/autocomplete?q=${encodeURIComponent(zipfPrefix())}&rank=${rank}`);
    lat.push(performance.now() - t0);
  }
  return lat;
}

async function runWrites(base: string, writes: number): Promise<void> {
  const tails = ["review", "deals", "near me", "best", "2026"];
  for (let i = 0; i < writes; i++) {
    const term = `${zipfPrefix()} ${tails[Math.floor(Math.random() * tails.length)]}`;
    await fetch(`${base}/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term }),
    });
  }
}

const getStats = async (base: string) => (await fetch(`${base}/stats`)).json() as Promise<any>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2));

  console.log("== WRITE REDUCTION (batching) ==");
  const w0 = await getStats(args.base);
  await runWrites(args.base, args.writes);
  await sleep(2000);
  const w1 = await getStats(args.base);
  const recv = w1.termsReceived - w0.termsReceived;
  const wrote = w1.dbWrites - w0.dbWrites;
  const batches = w1.flushBatches - w0.flushBatches;
  console.log(`  searches sent   : ${recv.toLocaleString()}`);
  console.log(`  db rows written : ${wrote.toLocaleString()}`);
  console.log(`  flush batches   : ${batches.toLocaleString()}`);
  if (wrote) {
    console.log(`  write reduction : ${(recv / wrote).toFixed(1)}x fewer rows, ` +
      `${Math.round(recv / Math.max(1, batches))}x fewer transactions`);
  }

  console.log("\n== READ LATENCY + HIT RATE ==");
  await runReads(args.base, Math.floor(args.reads / 5), args.rank);
  const r0 = await getStats(args.base);
  const chunks = await Promise.all(
    Array.from({ length: args.concurrency }, () =>
      runReads(args.base, Math.floor(args.reads / args.concurrency), args.rank)),
  );
  const lat = chunks.flat();
  const r1 = await getStats(args.base);
  const hits = r1.cacheHits - r0.cacheHits;
  const misses = r1.cacheMisses - r0.cacheMisses;
  const hr = hits + misses ? hits / (hits + misses) : 0;
  console.log(`  requests        : ${lat.length.toLocaleString()}`);
  console.log(`  client p50 / p95: ${pct(lat, 50)} ms / ${pct(lat, 95)} ms`);
  console.log(`  client p99      : ${pct(lat, 99)} ms`);
  console.log(`  cache hit rate  : ${(hr * 100).toFixed(1)}%  (${hits.toLocaleString()} / ${misses.toLocaleString()})`);
  console.log(`  server p95      : ${r1.latencyMs.p95} ms`);
  console.log(`  trie size       : ${r1.trieSize.toLocaleString()} terms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
