# Performance

Measured on one Express process against one Postgres and three Redis containers.
Dataset: 120k synthetic Zipf queries. Reproduce with
`npm run loadtest -- --reads 8000 --writes 20000`.

## Lookup latency — `GET /autocomplete`
- Server-side p95 around **1 ms** — a hit returns straight from Redis, a miss is
  resolved by the in-memory tree.
- Suggestions cause **zero** Postgres reads: the tree, not the database, backs a
  cache miss.

## Cache hit rate
- About **85%** across 8,000 mixed lookups on a synthetic Zipf prefix mix. Real
  traffic, which is more skewed, or a longer `TTL_SUGGEST` pushes it higher.

## Write reduction — batching
20,000 submissions in a single run:

| Submitted | Rows written | Flush transactions |
|---|---|---|
| 20,000 | ~4,600 | ~10 |

That is roughly 4× fewer rows once duplicates are merged, and about three orders
of magnitude fewer transactions. The catch is the un-flushed window lost on a
crash.

## Hash-ring balance
5,000 sample prefixes over 3 nodes at 512 vnodes each spread to roughly
**32% / 36% / 32%** — close to even. A node entering or leaving only shifts about
one key in N. Inspect a single prefix's owner with `GET /debug/routing?key=<p>`.

## Reproduce
```bash
npm run loadtest -- --base http://localhost:8080 --reads 8000 --writes 20000
curl 'http://localhost:8080/debug/ring?sample=5000'
```
