function hash(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x21f0aaad);
  h ^= h >>> 15;
  h = Math.imul(h, 0x735a2d97);
  h ^= h >>> 15;
  return h >>> 0;
}

export class Ring {
  private owner = new Map<number, string>();
  private slots: number[] = [];
  private members = new Set<string>();

  constructor(private readonly vnodes = 512) {}

  add(node: string): void {
    if (this.members.has(node)) return;
    this.members.add(node);
    for (let i = 0; i < this.vnodes; i++) {
      const slot = hash(`${node}:vn${i}`);
      if (this.owner.has(slot)) continue;
      this.owner.set(slot, node);
      this.slots.splice(this.lower(slot), 0, slot);
    }
  }

  remove(node: string): void {
    if (!this.members.has(node)) return;
    this.members.delete(node);
    this.slots = this.slots.filter((s) => this.owner.get(s) !== node);
    for (const [slot, n] of [...this.owner]) {
      if (n === node) this.owner.delete(slot);
    }
  }

  locate(key: string): string | null {
    if (this.slots.length === 0) return null;
    let i = this.upper(hash(key));
    if (i === this.slots.length) i = 0;
    return this.owner.get(this.slots[i]) ?? null;
  }

  inspect(key: string) {
    const h = hash(key);
    let i = this.upper(h);
    const wrapped = i === this.slots.length;
    if (wrapped) i = 0;
    return {
      key,
      keyHash: h,
      owner: this.locate(key),
      ringPosition: this.slots[i] ?? null,
      wrapped,
      totalVnodes: this.slots.length,
    };
  }

  spread(keys: string[]): Record<string, number> {
    const tally: Record<string, number> = {};
    for (const n of this.members) tally[n] = 0;
    for (const k of keys) {
      const node = this.locate(k);
      if (node) tally[node]++;
    }
    return tally;
  }

  private lower(target: number): number {
    let lo = 0, hi = this.slots.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.slots[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private upper(target: number): number {
    let lo = 0, hi = this.slots.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.slots[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}
