import { config, type Rank } from "./config.js";
import { decay, score } from "./scoring.js";
import { TopK } from "./heap.js";

export const MAX_TERM = 128;
const POOL = 64;
const SCAN_CAP = 2500;

interface Node {
  next: Map<string, Node>;
  terminal: boolean;
  pool: string[] | null;
}

export interface Row {
  term: string;
  hits: number;
  trend: number;
  ageSeconds: number;
}

const newNode = (): Node => ({ next: new Map(), terminal: false, pool: null });

export class Trie {
  private root = newNode();
  private entries = new Map<string, { hits: number; trend: number }>();

  size(): number {
    return this.entries.size;
  }

  build(rows: Row[]): void {
    this.root = newNode();
    this.entries = new Map();
    for (const r of rows) {
      const term = r.term.slice(0, MAX_TERM);
      if (!term) continue;
      this.entries.set(term, { hits: r.hits, trend: decay(r.trend, r.ageSeconds) });
      this.insert(term);
    }
    this.buildPools(this.root, "", 0);
  }

  search(prefix: string, rank: Rank): { term: string; hits: number }[] {
    const p = prefix.toLowerCase().trim();
    if (!p) return [];
    const node = this.walk(p);
    if (!node) return [];
    const candidates = node.pool ?? this.collect(node, p, SCAN_CAP);
    const heap = new TopK<string>(config.topK);
    for (const term of candidates) {
      const e = this.entries.get(term);
      if (e) heap.offer(term, score(rank, e.hits, e.trend));
    }
    return heap.drain().map(({ key }) => ({ term: key, hits: this.entries.get(key)!.hits }));
  }

  update(window: Map<string, number>): void {
    for (const [raw, delta] of window) {
      const term = raw.slice(0, MAX_TERM);
      if (!term) continue;
      const e = this.entries.get(term);
      if (e) {
        e.hits += delta;
        e.trend += delta;
      } else {
        this.entries.set(term, { hits: delta, trend: delta });
        this.insert(term);
      }
    }
  }

  private insert(term: string): void {
    let node = this.root;
    for (const ch of term) {
      let child = node.next.get(ch);
      if (!child) {
        child = newNode();
        node.next.set(ch, child);
      }
      node = child;
    }
    node.terminal = true;
  }

  private walk(prefix: string): Node | null {
    let node = this.root;
    for (const ch of prefix) {
      const child = node.next.get(ch);
      if (!child) return null;
      node = child;
    }
    return node;
  }

  private collect(from: Node, prefix: string, cap: number): string[] {
    const out: string[] = [];
    const stack: [Node, string][] = [[from, prefix]];
    while (stack.length > 0 && out.length < cap) {
      const [node, word] = stack.pop()!;
      if (node.terminal && this.entries.has(word)) out.push(word);
      for (const [ch, child] of node.next) stack.push([child, word + ch]);
    }
    return out;
  }

  private buildPools(node: Node, prefix: string, depth: number): void {
    if (depth > config.precomputeDepth) return;
    const words = this.collect(node, prefix, 10_000);
    const byHits = this.top(words, (e) => e.hits);
    const byTrend = this.top(words, (e) => e.trend);
    node.pool = [...new Set([...byHits, ...byTrend])];
    for (const [ch, child] of node.next) this.buildPools(child, prefix + ch, depth + 1);
  }

  private top(words: string[], by: (e: { hits: number; trend: number }) => number): string[] {
    return [...words]
      .sort((a, b) => by(this.entries.get(b)!) - by(this.entries.get(a)!))
      .slice(0, POOL);
  }
}
