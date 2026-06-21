# Autosuggest

![architecture](screenshots/architecture.png)

Type-ahead search backend. It returns the most likely completions for whatever a
user has typed so far, logs the queries people actually run, and answers each
lookup in well under a millisecond. Lookups are served from a Redis cache spread
across three nodes by consistent hashing, with an in-memory prefix tree behind
it; submitted searches are aggregated and flushed to PostgreSQL in batches.

**Stack:** TypeScript · Express · PostgreSQL · 3 Redis · vanilla-JS UI.
Trade-offs: [DESIGN.md](DESIGN.md). Numbers: [PERFORMANCE.md](PERFORMANCE.md).

## Run

```bash
docker compose up -d                 # Postgres + 3 Redis
cp .env.example .env
npm install

npm run ingest -- --synthetic 120000 # quick start, no download
npm start                            # http://localhost:8080
```

Postgres is on host port **5434**; Redis nodes on 6400/6401/6402.

## Dataset

AOL 2006 query log (real searches; counts derived by aggregation). To load it:

```bash
# download + unpack the AOL files into files/aol/, then load directly:
npm run ingest -- --dir files/aol --min-count 3 --top 1000000

# or aggregate once to a reusable TSV, then load the top slice cheaply:
npm run ingest -- --dir files/aol --min-count 2 --out files/aol.tsv
npm run ingest -- --agg-file files/aol.tsv --min-count 3 --top 1000000
```

Because the log records individual searches rather than totals, we count
occurrences of each normalized query to get its popularity; the distribution
comes out heavily skewed, which is exactly the shape the cache exploits.
`--synthetic N` skips the download and generates a comparable dataset.

## API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/autocomplete?q=<prefix>&rank=popular\|recent` | Top-10 prefix matches. `popular` = all-time, `recent` = recency-aware. |
| POST | `/track` `{"term":"..."}` | Returns `{"status":"recorded"}`; buffers the count. |
| GET | `/trending?limit=10` | Trending by decayed recency score. |
| GET | `/debug/routing?key=<p>` | Which cache node owns the prefix + HIT/MISS. |
| GET | `/debug/ring?sample=N` | Key distribution across nodes. |
| GET | `/stats` | Hit rate, write counts, write reduction, p50/p95/p99. |

```bash
npm run loadtest -- --reads 8000 --writes 20000   # performance report
```

## Layout

```
src/      server.ts · config.ts · ring.ts · cache.ts · trie.ts
          store.ts · buffer.ts · scoring.ts · trending.ts · stats.ts · heap.ts
scripts/  ingestDataset.ts · loadtest.ts
public/   index.html · app.js
```
