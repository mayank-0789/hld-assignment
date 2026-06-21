# Design Decisions & Trade-offs

The workload is lopsided. A suggestion lookup fires on every keystroke, while a
count update fires only when someone actually submits — so reads beat writes by
something like 5–10 to 1. The data itself is forgiving: a suggestion list that
is a few seconds out of date is still useful. The design leans on both facts.

Rough budget: ~10M daily users averaging 4 searches each is ~460 submits/s, and
if each search drives ~5 keystroke lookups that is ~2,300 reads/s (call it ~7k/s
at peak). Search popularity is heavily skewed, so a handful of prefixes account
for most of those reads.

## Read path

**Cache, because the hot set is tiny.** Since a small group of prefixes carries
most of the traffic, holding their results in memory turns the common case into
a single key fetch and keeps the database out of the keystroke loop entirely.
Skip the cache and every keystroke becomes a prefix scan and sort, which falls
apart at peak.

**One shared cache, not a copy per app node.** A per-node cache would store the
same entries many times over and force the nodes to tell each other when
something changed. A single logical cache sidesteps that: each entry exists once
and ages out in one place.

**Three Redis nodes instead of one.** Capacity isn't the reason — one node could
hold this comfortably. Splitting the keyspace means a node failure costs us a
third of the cache rather than all of it, so the database is never hit by a
cold-start stampede, and we get room to grow.

**Consistent hashing for routing.** Each node holds a distinct slice of keys, so
the router must always send a given prefix to the same place. Modulo hashing
does that until the node count changes, at which point almost every key moves. A
virtual-node ring keeps placement stable and limits the churn on a membership
change to about one part in N. It costs more code than a modulo; the stability
is worth it. The app nodes themselves are stateless and sit behind an ordinary
round-robin balancer.

**LRU eviction.** Popular prefixes get touched again almost immediately, so
recency is a good proxy for what to keep. LFU would model a stable popularity
curve a little better, but it needs decay to stop a once-viral entry from
camping forever, and the short TTLs mean the cache rarely fills enough for the
policy to matter.

**Freshness by TTL, not by tracking.** A single count change can invalidate many
cached prefixes at once, and chasing all of them is fiddly. Instead each entry
carries a short, jittered lifetime (~45s for suggestions, ~8s for trending); the
jitter staggers expiries so they don't all reload together. Writes deliberately
go *around* the cache and let the entry rebuild on the next miss, rather than
recomputing a top-10 on every submit that usually wouldn't change the order.

**Serving from an in-memory prefix tree.** A miss is answered by a trie, not by
the database, so the read path never touches Postgres. Locating a prefix is
linear in its length. We pre-build a candidate set only for the shortest, hottest
prefixes; deeper ones walk their subtree on demand under a fixed budget.
Selecting the final ten uses a bounded min-heap rather than sorting the whole
candidate list. Counts and recency are read live, so the same tree backs both
ranking modes.

**Two ranking modes.** `popular` orders purely by lifetime hit count. `recent`
mixes that with a recency term — `w_pop·ln(1+hits) + w_rec·trend` — where the
trend value decays exponentially (1h half-life) so a momentary surge cools off
on its own. The log on the count stops one runaway query from burying everything
genuinely climbing. Trending applies the decay at read time so terms that have
gone quiet drift down without any background job.

## Write path

**Buffer and flush in batches.** A submit bumps an in-process counter and the
endpoint returns right away; the persisted update happens behind it. The buffer
coalesces repeats and writes them out once it has either accumulated enough
distinct terms or waited long enough, as one additive UPSERT
(`hits = hits + EXCLUDED.hits`, so two overlapping flushes sum instead of one
stomping the other). Twenty thousand submits collapse into a few thousand rows
over roughly ten transactions. The cost: a crash forfeits whatever sits in the
current window — tolerable for counts that are approximate and rebuild
themselves. Real durability would mean a WAL or a durable queue.

**Postgres as the system of record.** On paper this looks write-heavy enough to
want an LSM store, but the batching already shrinks the write volume by several
times and the transaction count by orders of magnitude, so that pressure mostly
evaporates. Postgres then buys us a B-tree range scan for `LIKE 'prefix%'`,
transactional counts, and read replicas for scaling reads. An LSM engine like
Cassandra would only earn its place if writes were both enormous and impossible
to batch, or if we needed sharding with quorum reads. Redis remains the one
non-relational piece, as the cache.

## Consistency

The product tolerates stale suggestions, so we trade strict freshness for speed
and uptime. Under a partition we would rather return slightly old data than fail,
and in normal operation we answer from cache instead of re-validating against the
store — eventual consistency, AP/EL in PACELC terms. The `recorded` response to a
submit confirms only that the request was accepted; the count behind it settles
asynchronously.

## Decisions at a glance

| Area | Choice | Why not the other option |
|---|---|---|
| Caching | cache the hot prefixes | uncached → database-bound tail latency |
| Cache scope | one shared cache | per-node → duplication and coherence traffic |
| Cache nodes | three | one → single point of failure / stampede |
| Routing | consistent-hash ring | modulo (mass remap), round-robin (no placement) |
| Eviction | LRU | LFU (needs decay to behave) |
| Freshness | write-around + short TTL | write-through (recompute cost), tracked invalidation (fiddly) |
| Writes | buffered batch flush | per-submit writes (database-bound) |
| Store | PostgreSQL | LSM/NoSQL (unnecessary once batched) |
| Serving | prefix tree, lazy beyond short prefixes | precompute everything (wasteful), DB lookups (slow) |
| Top-k | bounded min-heap | full sort of candidates |
| Consistency | eventual, AP/EL | strong (pays in latency) |

## Where it falls short
- One absurdly hot prefix still pins to a single node; relieving that needs
  hot-key replication or a small per-node front cache.
- A crash loses the counts sitting in the unflushed window.
- The tree's recency figures drift between rebuilds and are only made exact when
  the tree is rebuilt from the store.
