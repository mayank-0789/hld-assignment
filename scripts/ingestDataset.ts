import fs from "node:fs";
import readline from "node:readline";
import zlib from "node:zlib";
import * as store from "../src/store.js";

interface Options {
  file?: string;
  dir?: string;
  synthetic?: number;
  aggFile?: string;
  out?: string;
  top?: number;
  minCount: number;
  append: boolean;
}

function readOptions(argv: string[]): Options {
  const opts: Options = { minCount: 1, append: false };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--file": opts.file = argv[++i]; break;
      case "--dir": opts.dir = argv[++i]; break;
      case "--synthetic": opts.synthetic = Number(argv[++i]); break;
      case "--agg-file": opts.aggFile = argv[++i]; break;
      case "--out": opts.out = argv[++i]; break;
      case "--top": opts.top = Number(argv[++i]); break;
      case "--min-count": opts.minCount = Number(argv[++i]); break;
      case "--append": opts.append = true; break;
    }
  }
  return opts;
}

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".txt") || f.endsWith(".txt.gz"))
    .map((f) => `${dir}/${f}`)
    .sort();
}

async function tallyFile(filePath: string, tally: Map<string, number>): Promise<void> {
  const stream = fs.createReadStream(filePath);
  const input = filePath.endsWith(".gz") ? stream.pipe(zlib.createGunzip()) : stream;
  const lines = readline.createInterface({ input, crlfDelay: Infinity });

  let queryCol = 1;
  let isHeader = true;
  let rows = 0;
  for await (const line of lines) {
    if (!line) continue;
    const cols = line.split(line.includes("\t") ? "\t" : ",");
    if (isHeader) {
      isHeader = false;
      const idx = cols.map((c) => c.trim().toLowerCase()).indexOf("query");
      if (idx >= 0) queryCol = idx;
      continue;
    }
    const query = (cols[queryCol] ?? "").trim().toLowerCase();
    if (!query || query === "-") continue;
    tally.set(query, (tally.get(query) ?? 0) + 1);
    rows++;
  }
  console.log(`  ${filePath}: ${rows.toLocaleString()} query rows`);
}

function writeTsv(pairs: [string, number][], path: string): void {
  fs.writeFileSync(path, pairs.map(([q, c]) => `${q}\t${c}`).join("\n") + "\n");
}

function readAgg(path: string, minCount: number): [string, number][] {
  const pairs: [string, number][] = [];
  for (const line of fs.readFileSync(path, "utf8").split("\n")) {
    const parts = line.split("\t");
    if (parts.length !== 2) continue;
    const count = Number(parts[1]);
    if (parts[0] && count >= minCount) pairs.push([parts[0], count]);
  }
  return pairs;
}

function buildSynthetic(target: number): [string, number][] {
  const topics = ["laptop", "headphones", "running shoes", "coffee maker", "office chair",
    "smartphone", "monitor", "mechanical keyboard", "backpack", "air fryer", "standing desk",
    "electric scooter", "yoga mat", "water bottle", "desk lamp", "winter jacket"];
  const intents = ["review", "deals", "near me", "vs", "best", "cheap", "under 500",
    "for students", "2026", "warranty", "setup guide", "alternatives"];
  const leads = ["", "buy ", "compare ", "refurbished ", "used "];

  const seen = new Set<string>();
  const phrases: string[] = [];
  build:
  for (const lead of leads) {
    for (const topic of topics) {
      for (const intent of intents) {
        const phrase = `${lead}${topic} ${intent}`.trim();
        if (!seen.has(phrase)) {
          seen.add(phrase);
          phrases.push(phrase);
        }
        if (phrases.length >= target) break build;
      }
    }
  }
  for (let i = 0; phrases.length < target; i++) {
    const phrase = `${topics[i % topics.length]} model ${i}`;
    if (!seen.has(phrase)) {
      seen.add(phrase);
      phrases.push(phrase);
    }
  }

  const exponent = 0.92;
  return phrases.map((phrase, idx) => [phrase, Math.max(1, Math.round(5_000_000 / (idx + 1) ** exponent))]);
}

async function main(): Promise<void> {
  const opts = readOptions(process.argv.slice(2));
  let pairs: [string, number][];

  console.log("aggregating...");
  if (opts.synthetic) {
    pairs = buildSynthetic(opts.synthetic);
  } else if (opts.aggFile) {
    pairs = readAgg(opts.aggFile, opts.minCount);
  } else if (opts.file || opts.dir) {
    const paths = opts.dir ? filesUnder(opts.dir) : [opts.file!];
    if (paths.length === 0) throw new Error("no .txt/.txt.gz files found");
    const tally = new Map<string, number>();
    for (const p of paths) await tallyFile(p, tally);
    pairs = [...tally].filter(([, c]) => c >= opts.minCount);
  } else {
    throw new Error("provide --file, --dir, --agg-file, or --synthetic");
  }

  if (opts.top) {
    pairs.sort((a, b) => b[1] - a[1]);
    pairs = pairs.slice(0, opts.top);
  }

  if (opts.out) {
    writeTsv(pairs, opts.out);
    console.log(`wrote ${pairs.length.toLocaleString()} rows to ${opts.out}`);
    return;
  }

  console.log(`${pairs.length.toLocaleString()} distinct terms to load`);
  if (pairs.length < 100_000) {
    console.warn(`WARNING: only ${pairs.length.toLocaleString()} terms (below the 100k target)`);
  }

  await store.connect();
  try {
    await store.migrate();
    if (!opts.append) await store.truncate();
    await store.bulkLoad(pairs);
    console.log(`done. rows in db: ${(await store.countRows()).toLocaleString()}`);
  } finally {
    await store.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
