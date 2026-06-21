export class TopK<T> {
  private heap: { key: T; score: number }[] = [];

  constructor(private readonly k: number) {}

  offer(key: T, score: number): void {
    if (this.heap.length < this.k) {
      this.heap.push({ key, score });
      this.siftUp(this.heap.length - 1);
    } else if (score > this.heap[0].score) {
      this.heap[0] = { key, score };
      this.siftDown(0);
    }
  }

  drain(): { key: T; score: number }[] {
    return [...this.heap].sort((a, b) => b.score - a.score);
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.heap[parent].score <= this.heap[i].score) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private siftDown(i: number): void {
    const n = this.heap.length;
    for (;;) {
      const left = 2 * i + 1, right = 2 * i + 2;
      let min = i;
      if (left < n && this.heap[left].score < this.heap[min].score) min = left;
      if (right < n && this.heap[right].score < this.heap[min].score) min = right;
      if (min === i) break;
      this.swap(i, min);
      i = min;
    }
  }

  private swap(a: number, b: number): void {
    [this.heap[a], this.heap[b]] = [this.heap[b], this.heap[a]];
  }
}
