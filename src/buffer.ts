import { config } from "./config.js";
import { stats } from "./stats.js";
import { MAX_TERM } from "./trie.js";

type FlushHandler = (window: Map<string, number>) => Promise<void>;

export class WriteBuffer {
  private buf = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();

  constructor(private readonly handler: FlushHandler) {}

  start(): void {
    this.timer = setInterval(() => void this.flush(), config.flushMs);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
    await this.flushing;
  }

  add(term: string): void {
    const clean = term.toLowerCase().trim().slice(0, MAX_TERM);
    if (!clean) return;
    stats.termsReceived += 1;
    this.buf.set(clean, (this.buf.get(clean) ?? 0) + 1);
    if (this.buf.size >= config.flushSize) void this.flush();
  }

  pending(): number {
    return this.buf.size;
  }

  private flush(): Promise<void> {
    if (this.buf.size === 0) return this.flushing;
    const window = this.buf;
    this.buf = new Map();
    this.flushing = this.flushing
      .then(() => this.handler(window))
      .catch((err) => console.error("[flush] failed:", err));
    return this.flushing;
  }
}
