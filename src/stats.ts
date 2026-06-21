const LATENCY_CAP = 5000;

class Stats {
  cacheHits = 0;
  cacheMisses = 0;
  dbWrites = 0;
  flushBatches = 0;
  termsReceived = 0;

  private samples: number[] = [];
  private writeAt = 0;

  recordLatency(ms: number): void {
    if (this.samples.length < LATENCY_CAP) {
      this.samples.push(ms);
    } else {
      this.samples[this.writeAt] = ms;
      this.writeAt = (this.writeAt + 1) % LATENCY_CAP;
    }
  }

  snapshot(extra: Record<string, unknown> = {}) {
    const lookups = this.cacheHits + this.cacheMisses;
    return {
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      hitRate: lookups ? round(this.cacheHits / lookups, 4) : 0,
      dbWrites: this.dbWrites,
      flushBatches: this.flushBatches,
      termsReceived: this.termsReceived,
      writeReduction: this.dbWrites ? round(this.termsReceived / this.dbWrites, 2) : null,
      latencyMs: {
        samples: this.samples.length,
        p50: this.percentile(50),
        p95: this.percentile(95),
        p99: this.percentile(99),
      },
      ...extra,
    };
  }

  private percentile(p: number): number {
    if (this.samples.length === 0) return 0;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.round((p / 100) * (sorted.length - 1)));
    return round(sorted[idx], 3);
  }
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export const stats = new Stats();
