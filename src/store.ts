import pg from "pg";
import { config } from "./config.js";
import { stats } from "./stats.js";
import type { Row } from "./trie.js";

const LAMBDA = Math.LN2 / config.halfLifeSec;
const MAX_PARAMS = 900;

let pool: pg.Pool;

export async function connect(): Promise<void> {
  pool = new pg.Pool({
    host: config.pgHost,
    port: config.pgPort,
    user: config.pgUser,
    password: config.pgPassword,
    database: config.pgDb,
    max: 10,
  });
  await pool.query("SELECT 1");
}

export async function disconnect(): Promise<void> {
  await pool?.end();
}

export async function migrate(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS search_terms (
      term         TEXT PRIMARY KEY,
      hits         BIGINT NOT NULL DEFAULT 0,
      trend_score  DOUBLE PRECISION NOT NULL DEFAULT 0,
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS search_terms_prefix ON search_terms (term text_pattern_ops);");
  await pool.query("CREATE INDEX IF NOT EXISTS search_terms_trend ON search_terms (trend_score DESC);");
}

export async function truncate(): Promise<void> {
  await pool.query("TRUNCATE search_terms;");
}

export async function countRows(): Promise<number> {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM search_terms;");
  return rows[0].n;
}

export async function bulkLoad(pairs: [string, number][]): Promise<void> {
  const perChunk = Math.floor(MAX_PARAMS / 2);
  for (let i = 0; i < pairs.length; i += perChunk) {
    const chunk = pairs.slice(i, i + perChunk);
    const tuples: string[] = [];
    const params: unknown[] = [];
    chunk.forEach(([term, hits], j) => {
      tuples.push(`($${j * 2 + 1}, $${j * 2 + 2})`);
      params.push(term, hits);
    });
    await pool.query(
      `INSERT INTO search_terms (term, hits) VALUES ${tuples.join(",")}
       ON CONFLICT (term) DO UPDATE SET hits = search_terms.hits + EXCLUDED.hits;`,
      params,
    );
  }
}

export async function flushWindow(window: Map<string, number>): Promise<number> {
  if (window.size === 0) return 0;
  const items = [...window];
  const perChunk = Math.floor((MAX_PARAMS - 1) / 2);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < items.length; i += perChunk) {
      const chunk = items.slice(i, i + perChunk);
      const lambdaParam = chunk.length * 2 + 1;
      const tuples: string[] = [];
      const params: unknown[] = [];
      chunk.forEach(([term, inc], j) => {
        tuples.push(`($${j * 2 + 1}, $${j * 2 + 2}::bigint, $${j * 2 + 2}::double precision, now())`);
        params.push(term, inc);
      });
      params.push(LAMBDA);
      await client.query(
        `INSERT INTO search_terms (term, hits, trend_score, last_seen_at)
         VALUES ${tuples.join(",")}
         ON CONFLICT (term) DO UPDATE SET
           hits = search_terms.hits + EXCLUDED.hits,
           trend_score = search_terms.trend_score
             * exp(-($${lambdaParam}::double precision) * EXTRACT(EPOCH FROM (now() - search_terms.last_seen_at)))
             + EXCLUDED.trend_score,
           last_seen_at = now();`,
        params,
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  stats.dbWrites += window.size;
  stats.flushBatches += 1;
  return window.size;
}

export async function loadAll(): Promise<Row[]> {
  const { rows } = await pool.query(
    `SELECT term, hits, trend_score, EXTRACT(EPOCH FROM (now() - last_seen_at)) AS age FROM search_terms;`,
  );
  return rows.map((r) => ({
    term: r.term,
    hits: Number(r.hits),
    trend: Number(r.trend_score),
    ageSeconds: Number(r.age ?? 0),
  }));
}

export async function topTrending(limit: number): Promise<{ term: string; trend: number; ageSeconds: number }[]> {
  const { rows } = await pool.query(
    `SELECT term, trend_score, EXTRACT(EPOCH FROM (now() - last_seen_at)) AS age
     FROM search_terms ORDER BY trend_score DESC LIMIT $1;`,
    [limit],
  );
  return rows.map((r) => ({
    term: r.term,
    trend: Number(r.trend_score),
    ageSeconds: Number(r.age ?? 0),
  }));
}
