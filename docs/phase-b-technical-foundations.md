# Phase B — Technical Foundations

This document records reusable safeguards added on the isolated
`phase-b/technical-foundations` branch and the gates required before they are
connected to the deployed Worker.

## Current implementation boundary

The modules in this phase are tested building blocks. They are not yet wired
into the live market-sync handler, D1 write path, admin routes, or reference-data
sync routes. A successful repository build or Worker preview does not prove
that production or the stable test Worker is using these modules.

## Market data contract

The market adapter deliberately keeps the OSRS Wiki Prices API feeds distinct:

- `/latest` supplies the instant high/low price observations.
- `/1h` supplies hourly averages and high-/low-side traded volumes.
- Records are joined by numeric item ID.
- A total volume is known only when both `highPriceVolume` and
  `lowPriceVolume` are valid values. A genuine numeric zero is valid; null,
  missing, blank and boolean values are unknown.
- Volume-dependent signals must remain disabled when the configured minimum
  item count or coverage threshold is not met.
- Stale or malformed aggregate snapshots must not be used for signal creation.
- API timestamps are Unix seconds. The adapter converts to milliseconds for
  the existing history timestamp convention and derives the local hour using
  the Europe/London 00–23 clock, including daylight-saving transitions.
- The single hourly history price is volume-weighted across the two transaction
  sides. A side with zero volume contributes no weight; if a side has positive
  volume but lacks a usable average price, or if combined volume is zero, the
  history row is omitted rather than inventing a midpoint or selecting the low
  side by default.

The test database schema was checked read-only. It already contains
`market_current`, `market_events`, `market_price_history`,
`market_hourly_stats` and `market_snapshots`; the history/event/hourly tables
were empty at the time of the check. There were 150 `market_current` rows and
none had non-zero high- or low-side volume. This confirms that the adapter is
not yet feeding the actual Worker/D1 path.

Before Worker integration, confirm the live D1 history schema, uniqueness key,
retention policy, transaction size, and existing aggregation semantics. Then
perform a test-only dry comparison against a known snapshot before enabling any
writes.

## Upstream request resilience

`src/ingestion-fetch.js` is an injectable GET-only JSON fetch helper. It:

- retries network failures, malformed JSON and a narrow set of transient HTTP
  statuses;
- uses capped exponential backoff;
- honours `Retry-After` seconds and HTTP-date values;
- refuses to retry earlier than a server-requested interval when that interval
  exceeds the configured wait ceiling;
- never retries an aborted request or a non-transient HTTP response;
- returns the parsed payload, response status and attempt count.

`src/market-volume-fetch.js` uses the retry helper for both `/latest` and
`/1h` price feed requests. It returns per-feed attempt counts alongside the
joined snapshot, and still fails closed on malformed or stale hourly data.

`src/ingestion-source-batch.js` composes that helper across independent
read-only sources with a configurable concurrency ceiling, stable input-order
results, and explicit required/optional failure reporting. A caller must check
`complete` and `failedRequired` before advancing source cursors or committing
any database changes.

Cancellation is distinct from a source failure. An abort signal now cancels an
active fetch, interrupts retry backoff, rejects the batch, and prevents workers
from dequeuing more sources. This avoids a cancelled sync continuing to consume
upstream requests in the background. Regression tests cover pre-aborted signals,
cancellation during backoff, and cancellation with multiple requests in flight.

Use these helpers for idempotent upstream reads only. Do not use them to replay
POSTs, database writes, or other mutating operations. Keep per-source retry
settings conservative and avoid concurrent retry storms.

The market-volume adapter also rejects overflowed combined volume totals
instead of marking them as complete coverage. The snapshot fetcher now accepts
a caller AbortSignal and cancels the sibling feed request when either /latest
or /1h fails, avoiding orphaned upstream requests. Tests cover overflow,
caller cancellation, and sibling-feed cancellation.

## Reference snapshot acceptance

`src/reference-snapshot-gate.js` is a pure, fail-closed acceptance check for
future reference-data imports. The caller must declare its required dataset
families, supply measurements computed from the actual canonical payloads,
and set an explicit maximum snapshot age. The gate requires:
- a named source and non-empty source revision;
- an explicit `complete: true` marker;
- a canonical UTC generation timestamp within the caller's freshness window
  (with a small, configured allowance for clock skew);
- a positive, safe-integer record count and SHA-256 checksum in the manifest
  for every required dataset;
- measured record counts and SHA-256 digests for the actual payloads, matching
  the manifest exactly; and
- valid optional byte-size metadata when supplied.

`src/reference-snapshot-measure.js` supplies the matching measurement
routine. It recursively sorts object keys, preserves array order, rejects
non-JSON values/accessors/sparse arrays/cycles, and returns positive record
count, UTF-8 byte length and SHA-256 over the canonical JSON. Its output is the
`actualDatasets` shape consumed by the acceptance gate. The importer must
measure the exact payload it intends to write, then compare the result against
the manifest. The acceptance gate validates digest format and parity; it does
not fetch data, write to D1, infer whether a source is trustworthy, or grant
import permission by itself. The
import caller must still validate record schemas, cross-dataset relationships,
expected coverage and a dry-run diff before any write. Tests cover stale,
future, impossible and malformed dates, incomplete snapshots, missing
datasets/measurements, empty counts, count and digest mismatches, invalid
digests and invalid gate configuration.

## Schema-aware reference import preflight

`src/reference-import-plan.js` adds a write-free preflight for two existing
migration targets:
- `items` maps to `osrs_items` (migration 0004);
- `npcs` maps to `osrs_npcs` (migration 0004).

The caller must supply the result of a read-only schema inspection for the
target table. The helper rejects missing, malformed, missing-column or
extra-column schema descriptions before it prepares any rows. It validates the
entire record array and blocks the whole plan on a malformed record, invalid
field type, conflicting ID aliases or duplicate primary key. A blocked plan
contains no rows or chunks, so a caller cannot accidentally import only the
valid subset.

Successful plans:
- map the documented item and NPC identifier/field aliases to the exact
  migration columns;
- retain the complete canonical source record in `data_json`;
- keep missing optional facts as `null` rather than substituting zero;
- map only an explicit `linked_id` to the legacy singular column. Separate
  cache relationships such as `linked_id_item`, `linked_id_noted` and
  placeholder links remain in `data_json` rather than being collapsed;
- sort records by primary key and split them into caller-sized batches, with a
  hard maximum of 100 rows per batch and a default snapshot limit of 50,000
  records.

An accepted result is labelled `ready_for_review`, not imported or committed.
The helper generates no SQL, opens no database connection and performs no
writes. The importer must still run the snapshot measurement/gate, validate
cross-dataset relationships and review the dry-run diff before any D1 write.
Tests cover schema drift, duplicate IDs, aliases, null-vs-zero semantics,
canonical raw-data retention, deterministic sorting and batch limits.

`src/reference-import-prepare.js` composes the preceding helpers into one
write-free preparation path. It requires the upstream adapter to explicitly
report `sourceComplete: true`, measures the supplied dataset arrays itself,
builds the snapshot manifest from those exact arrays, runs the freshness and
checksum gate, and only then builds the selected item/NPC import plan. It also
requires the selected dataset family to be in the caller's required family
list. A missing required family fails at the snapshot gate before any plan is
created. The caller remains responsible for deriving `sourceComplete` from
the upstream source's documented completeness metadata; this helper cannot
independently prove the remote source is complete.

## OpenRS2 revision selection and decoder hand-off

`src/openrs2-cache.js` validates the documented OpenRS2 cache metadata:
- the archive must be the English, live Old School RuneScape cache;
- its disk store must be marked valid;
- index and group counts must be positive, valid counts must match total
  counts, and the build number must be valid;
- the cache timestamp must be a real UTC timestamp (impossible calendar dates,
  timezone-free values and non-UTC offsets are rejected).

The selector skips incomplete uploads and orders eligible revisions by game
build first, then archive ID. This matters because OpenRS2 archive IDs follow
import order, not game chronology; a higher ID can belong to an older game
build.

`src/openrs2-reference-import.js` ties the selected cache revision to the
decoder output before calling the generic preparation path. The decoded
revision ID/build must exactly match the selected latest complete cache, and
the decoder must report completion of all required dataset families. The
selected cache timestamp becomes the snapshot timestamp, so an old archive
cannot appear fresh just because a new import process ran.

OpenRS2 cache-level completeness and decoder-output completeness are separate
checks. The cache metadata does not prove that the decoder emitted every
required dataset or record. The internal decoder adapter must set
`decoderComplete: true` only after all requested families were fully decoded
and emitted for the selected revision. The wrapper itself does not download or
decode the cache, and it does not write to D1.

Upstream metadata contract and implementation inspected:
https://github.com/osrs-api/osrs-api/blob/main/packages/server/src/openrs2.ts
https://github.com/osrs-api/osrs-api/blob/main/packages/server/src/updater.ts


`src/market-crash-candidate.js` adds a conservative, pure candidate gate for
historical price-drop analysis. It requires a minimum observation count and
history span, recent observations without excessive gaps, sufficient volume
coverage, a fresh latest observation, a configured drop from the prior window
peak, a still-falling latest price, and a recent volume surge over a median
baseline. Rejections carry explicit reasons. The result is labelled a
**candidate**, not proof of manipulation or a confirmed crash. The default
thresholds are provisional and must be calibrated with real historical data
and backtests before any live signal is enabled. This helper is not connected
to the deployed Worker.

The numeric checks use an overflow-safe median midpoint. A volume ratio that
cannot be represented as a finite number is rejected rather than treated as an
extreme confirming surge. Regression cases cover large finite prices/volumes,
very small baseline volume and unrepresentable ratios.

## D1 write accounting

`src/d1-write-budget.js` reads D1's per-query `meta.rows_written` value and
aggregates batch results without treating missing metadata as zero. It provides
a fail-closed soft-budget check with a default internal ceiling of 25,000 rows.

Important accounting rules:

- Prefer the exact D1 query metadata over estimates after a write completes.
- Plan estimates must include index writes where applicable; counting only
  inserted table rows can understate actual usage.
- A D1 batch is a collection of statements; preserve and sum the metadata from
  each statement.
- If any statement lacks usable metadata, mark the batch aggregate incomplete.
  Do not silently count the missing statement as zero.
- If the sum of individually valid counters exceeds JavaScript safe-integer
  precision, mark the aggregate incomplete and return an unknown total.
- The 25,000 figure is an internal safety ceiling, not the platform quota.
  Reconcile actual rolling usage before changing it.

A test-only `data_meta.d1_writer_config` record had a stale 50,000 soft limit.
It was changed with a guarded, single-row update to 25,000 while retaining the
existing mapping chunk and market-sync interval. Cloudflare reported exactly
one row written for that administrative update, and a subsequent read verified
the new value. No market tables or user data were changed by this operation.

Cloudflare documents that indexes can add rows-written accounting and that
query metadata exposes rows written:
https://developers.cloudflare.com/d1/platform/pricing/
https://developers.cloudflare.com/d1/observability/metrics-analytics/

## Migration tracking and schema drift

`src/migration-audit.js` compares repository migration names, the presence of
the D1 migration ledger, recorded migration names and observed schema objects.
It never executes SQL and never authorizes automatic migration application.

The migration audit helper was intentionally tightened so it never returns
automatic-apply permission, even when the ledger appears clean. It is an
assessment tool only; migration execution always remains a separate reviewed
operation.

The test database does not contain a `d1_migrations` table. A read-only
comparison of the six repository migrations against D1's stored
`sqlite_master` definitions matched all 53 expected application objects:
35 tables and 18 indexes, with no missing objects, unexpected application
objects, or normalized SQL-definition mismatches. The comparison excluded
Cloudflare/SQLite internal objects and normalized whitespace plus
`IF NOT EXISTS` clauses.

This establishes final schema-definition parity, including column and
constraint declarations. It does not establish which commands originally ran
or their historical order because the migration ledger is absent. No migration
was run and no ledger was created or fabricated. A migration-ledger repair
remains a separate reviewed operation.

## Test database data-source snapshot

The read-only check showed the prices feed marked healthy, while OSRSBox item
summary, items, monsters, prayers, and Wiki content sources were marked as
errors. The test database contained 4,684 `osrs_items`, 88
`osrs_monster_data` rows, 2,223 `osrs_item_data` rows, and no rows in
`osrs_monsters` or `osrs_prayers`. This points to a reference-data recovery
problem, not simply a missing retry primitive.

## Gates before live integration

1. Reconcile the test database's actual schema and migration history without
   resetting or dropping any data.
2. Make the Worker change using a narrowly scoped edit and review the exact
   diff before it is committed.
3. Keep test and production D1 bindings and deployment targets distinct.
4. Exercise test-only ingestion with a dry run first; inspect returned D1
   `rows_written` metadata and compare it with the preflight estimate.
5. Verify that partial, stale, missing and low-coverage data cannot produce
   trusted volume signals.
6. Confirm admin credential handling and public sync controls on the test
   environment before any production change is considered.
7. Run regression tests, production build, API checks and a test-environment
   smoke test. Record each result independently.
8. Complete a narrowly scoped Worker patch for price ingestion, source recovery,
   guarded sync triggering and admin-secret binding. Do not replace the full
   monolithic Worker unless a reviewed patch preserves every unrelated route.

No remote migration, test database reset, stable test deployment, production
deployment or production merge is implied by the presence of these modules.


## Latest verification checkpoint — 1 January 2027

The latest full application-code regression run is GitHub Actions #457
(workflow run ID 53197679470) on commit
`25ff4fad43f8ddf72042910bb7a8cb586a98c62c`: 308 tests passed, zero failed;
the production build passed; and the versioned source/production bundle
archive was packaged and uploaded successfully. This run includes the
OpenRS2 entity adapter, relation-integrity checks, D1 field-mapping tests and
the explicit non-noted mapping for placeholder/stack variants.

The latest application modules covered by run #457 include:
- canonical reference snapshot measurement and manifest/freshness/checksum
  gating;
- schema-aware, fail-closed item/NPC import planning;
- the composed snapshot-to-import preparation path;
- OpenRS2 cache metadata validation and revision selection; and
- an OpenRS2-specific import wrapper that verifies the decoder output
  revision matches the selected complete cache and requires an explicit
  decoder-completion result for all required dataset families.

The Cloudflare non-production branch preview containing the OpenRS2
entity adapter and noted-variant mapping completed successfully (build UUID
`add9f839-bc3d-4c0b-b438-6d7a77707419`), built from application-code commit
`9c9528a74b9dc0c91ebdacb44bacd39da3871734`. The following
`25ff4fa` commit added the final regression assertion without changing the
application code. Preview URL:
`https://phase-b-technical-foundations-osrsflipit.prices-app.workers.dev`.
A separate build for the later test-only commit was initializing at this
checkpoint (UUID `72714cba-18af-41a3-8469-32a1fe6ea866`). This remains a
non-production branch preview, not the stable test Worker, and does not
prove live API or D1 routes are healthy.

The successful GitHub build still reports existing frontend/tooling warnings:
- esbuild reports a CSS syntax warning for a literal escaped newline before a
  Combat Studio selector in the combined CSS input.
- Vite reports at least one minified JavaScript chunk larger than 500 kB.
- The archive/dependency tooling reports Node deprecations for `punycode`
  and legacy `url.parse()`.
These warnings did not fail the build and are separate cleanup work.

The test D1 status from the latest read-only audit remains:
- `d1_writer_config` is `softLimit: 25000`, `mappingChunk: 100`,
  `marketSyncMs: 900000`.
- `market_current` has 150 rows; none have non-zero high/low volume. Neither
  volume column is NULL in those rows, so the stored values are zero rather
  than missing.
- `market_price_history`, `market_events`, and `market_hourly_stats`
  each have zero rows.
- A normalized read-only SQL comparison matched all 53 expected
  `CREATE TABLE`/`CREATE INDEX` objects from migrations 0001–0006 against
  D1: 35 tables and 18 indexes, with zero missing, extra, or
  definition-mismatched objects. The `d1_migrations` ledger remains absent,
  so historical execution order is still unproven; no ledger entries were
  fabricated.
- The previous read-only integrity check returned `ok` for
  `PRAGMA quick_check`; `PRAGMA foreign_key_check` returned no violations.
- One of six reference-data sources (prices) remains marked healthy; the other
  five remain in error. The current source errors include upstream HTTP 502
  responses, a failed Wiki content batch, and a Worker subrequest-limit error
  for the OSRSBox prayer source. The `osrs_monsters` and `osrs_prayers`
  tables remain empty.

The reference-data source review is in
`docs/reference-data-source-recovery.md`. It found an OSRSBox item sample
last updated on 1 October 2024, a promising but resource-heavy cache-derived
alternative, separate Wiki-only enrichment gaps and licensing constraints,
and that the optional R2 destination cannot currently be used because R2 is
not enabled in the Cloudflare account. No storage product was enabled.

The current reference-data pre-import path is composed of:
- `src/openrs2-cache.js`: validates OpenRS2's live English OSRS cache
  metadata, valid disk store, complete positive index/group counts, real UTC
  timestamp and game build. It selects the highest eligible game build, then
  archive ID; archive ID alone is not used to choose a revision.
- `src/openrs2-reference-import.js`: ties the selected cache revision to the
  decoder output's exact revision ID/build, requires an explicit decoder
  completion result for every required dataset family, uses the source cache
  timestamp for freshness and then runs the generic import preparation path.
- `src/openrs2-entity-adapter.js`: adapts the actual decoded entity/relation
  arrays into item/NPC import records, preserves original source data and typed
  relations, validates both relationship endpoints, and never collapses links
  into the singular legacy `linked_id` field.
- `src/reference-snapshot-measure.js`: deterministic canonical JSON
  measurements (sorted object keys, preserved array order, SHA-256 and byte
  length), with rejection of unsupported JSON shapes.
- `src/reference-snapshot-gate.js`: source revision, completeness, canonical
  UTC timestamp/freshness, measured record-count and checksum parity checks.
- `src/reference-import-plan.js`: exact migration-column mapping for
  `osrs_items`/`osrs_npcs`, requiring read-only schema introspection;
  whole-snapshot rejection on schema drift, bad records, alias conflicts or
  duplicate IDs; canonical raw-data retention; unknown values stay unknown;
  deterministic batches capped at 100 rows.
- `src/reference-import-prepare.js`: measures the supplied arrays itself,
  creates the manifest, runs the snapshot gate and only then builds the
  selected import plan. The selected dataset must be in the declared required
  family list.

OpenRS2 cache completeness and decoder-output completeness are separate.
OpenRS2 metadata proves the archive upload is complete, not that the decoder
has emitted every requested family. The internal decoder adapter must set its
completion result only after all required outputs are fully decoded and
emitted for the exact selected revision. These are standalone, write-free
helpers: they do not fetch/decode the cache, connect to D1, generate SQL or
write records. The importer must still validate relationships, coverage and a
reviewed dry-run before any D1 write.

## Isolated OpenRS2 snapshot builder

The first executable cache-decoding pipeline is now in the branch:

- `.github/workflows/openrs2-snapshot.yml` runs manually or when the small
  set of decoder-pipeline files changes on the Phase B branch. It checks out
  the upstream decoder at pinned commit
  `fcaebdb47996a53f7df37fb744fbe8ef9c8434a8`, installs its frozen pnpm
  lockfile, and runs it on an Ubuntu GitHub Actions runner with Node 24.
- `scripts/run-openrs2-cache-build.mjs` selects the latest complete live
  English OSRS cache, streams and hashes the archive, verifies the ZIP entry
  paths before extraction, checks the expected cache file exists, runs the
  upstream decoder in its own process, then reads the generated SQLite
  database read-only.
- `src/openrs2-snapshot-report.js` requires a successful decoder exit,
  exact cache ID/build and expected upstream database schema version,
  successful SQLite integrity and foreign-key checks, valid item/NPC
  relationships, and successful canonical dataset measurements.
- The report contains only cache revision, upstream commit, archive checksum,
  record counts and canonical dataset checksums. It does not contain decoded
  game records. Temporary cache files, the decoded SQLite database and the
  in-memory dataset arrays are removed when the job finishes.

The first completed core decode exposed why freshness must be an independent
gate: the selector initially chose cache 659/build 202 from December 2021
because the timestamp parser accepted only a trailing `Z` and rejected
equivalent zero-offset `+00:00` timestamps on newer cache records. The parser
now normalises both UTC representations while still rejecting non-zero
offsets and impossible dates. The builder rejects a selected cache older than
30 days before downloading it; the report builder repeats that freshness
check and rejects timestamps more than five minutes in the future. Rejected
cache metadata is summarised by reason code so source-selection regressions
are visible rather than silently selecting an old snapshot.

The workflow intentionally does not upload a raw-data artifact, write to D1,
call a Worker route or deploy anything. This avoids publishing decoded game
content from the public repository while commercial redistribution rights are
unresolved. The first full decoder run exposed an upstream compatibility defect:
`GameVal.all(cache, 12)` returned no sprite-name map for the selected cache,
but the pinned decoder spread the result without a fallback and threw
`TypeError: (intermediate value) is not iterable`. The cache download,
archive extraction, dependency installation and initial item/NPC decode steps
had completed before that failure.

To address this without maintaining a broad upstream fork,
`src/openrs2-decoder-patch.js` applies four exact, version-checked
replacements to the temporary upstream checkout. Missing optional item/NPC/
object internal-name maps become empty maps; no entity or combat data is
fabricated. Immediately after the required item/NPC/object entity and
relationship decode, the temporary decoder returns those core entities with
empty optional tables. This skips unrelated sprite, DB-table, guide and map
decoding, which are not needed for the item/NPC reference import and where
the first run encountered a corrupt gzip archive in a map region. The patcher
aborts if any expected upstream expression is missing or appears more than
once, so upstream source drift cannot be silently patched at the wrong
location. Dedicated tests cover the exact replacements and fail-closed
source-drift behaviour.

The workflow applies this compatibility patch only to the ephemeral checkout
before running the decoder again. A green unit-test/build workflow alone does
not prove the cache download and core decode succeeded.


The first successful core-only decode reached the adapter and exposed
cache ID-zero sentinel entities and relationships pointing to ID zero. These
are not valid IDs for the existing D1 reference tables (the import planner
requires positive IDs). The adapter now excludes only those explicit ID-zero
sentinels and their relations, reports the exclusion counts in the snapshot
metadata, and continues to reject negative/non-integer IDs and other broken
relationship endpoints. This avoids either importing invalid primary keys or
silently hiding data-quality problems.

`src/openrs2-entity-adapter.js` maps the decoded cache shape into the
reference-plan input shape. It consumes the decoder's entity and relation
arrays, keeps all supported item kinds (including noted and placeholder
variants), maps the cache's item and NPC fields, and attaches typed
relationships to their source record. It retains the original nested source
data as well as the relationship list in the canonical payload. It rejects
duplicate entity IDs, malformed identity/data fields, invalid relationship
records, and relationships whose source or target entity is missing. It does
not map a relationship into the ambiguous singular `linked_id` column.

The adapter maps only data actually supplied by the cache. GE limits,
high-alchemy values and item icons remain unknown when absent; NPC max hits,
drops, immunities, weaknesses and spawn locations also remain outside this
cache-derived dataset. These must not be inferred from unrelated fields.

The user reports the stable test website loads and appears normal on iPhone.
This confirms a user-observed page load only; no independent live HTTP/API or
admin-auth smoke test has been completed. No sync endpoint was invoked and no
D1 writes were made during the source-review or import-preparation work.

## Import preflight and enrichment-preserving merge

The successful cache run for revision 2807/build 243 (source timestamp
16 December 2026) decoded and measured 35,095 item records and 17,027 NPC
records. It retained 117,268 typed relationships and explicitly excluded one
ID-zero item, one ID-zero NPC and 104 relations involving ID zero. SQLite
integrity passed with zero foreign-key violations.

`src/openrs2-snapshot-report.js` now runs both item and NPC datasets through
`prepareReferenceImport` against the repository migration column contracts.
Both passed: 35,095 rows into `osrs_items` in 351 batches of 100, and 17,027
rows into `osrs_npcs` in 171 batches of 100. The report explicitly labels
this as a migration-contract preflight, not live D1 schema verification.

A separate read-only check of the current test D1 used
`PRAGMA table_info(osrs_items)` and `PRAGMA table_info(osrs_npcs)`. The live
tables contain exactly the expected 14 and 12 columns respectively, matching
the import targets. Current test D1 holds 4,684 item rows and 88 NPC rows.
All 4,684 existing item rows have non-null icon, high-alchemy and GE-limit
values; all 88 NPC rows have non-null `attributes_json`.

That existing enrichment must survive a cache import. The new pure helper
`src/reference-import-merge.js` therefore:
- preserves existing non-null item icon/high-alch/GE-limit values and legacy
  linked IDs when the incoming cache leaves them unknown;
- preserves existing NPC attributes and other optional fields when incoming
  values are null;
- merges `data_json` so incoming cache data updates authoritative fields while
  old Wiki-only keys survive if the cache omits them or supplies null;
- clears a stale NPC combat level only when the cache explicitly marks it as
  absent (`combatLevel: -1`);
- never deletes existing rows absent from the new snapshot; and
- blocks the entire merge on malformed JSON, duplicate IDs or invalid keys.

`src/reference-import-cursor.js` plans bounded daily work and provides a
revision-bound cursor. It caps each batch at 100 rows and the configured daily
soft limit at 25,000. The cursor is advanced per batch only after that batch
has committed; an interrupted run can resume from the last persisted
`cursorAfter` without skipping or repeating IDs. It plans items first, then
NPCs, and never deletes rows.

A more conservative budget review corrected the earlier record-count
only schedule. The read-only test D1 check on 2 January 2027 showed
`d1_write_budget` at 273 writes and `d1_writer_config.softLimit` at 25,000.
Live index inspection found two secondary indexes on `osrs_items`, one on
`osrs_npcs`, and one primary-key index on `data_meta`. Because D1's
`meta.rows_written` includes index writes, reserving one write per imported
record would undercount actual usage.

The executor now reads the live index counts before planning. It conservatively
estimates each item UPSERT as three writes (table row plus two indexes), each
NPC UPSERT as two writes (table row plus one index), and reserves eight
additional writes for the four metadata mutations in each atomic batch (each
metadata row plus its key index). It reserves this estimated D1 write cost,
not just the number of imported records. It also compares the returned
`meta.rows_written` totals against the estimate; an unexpected overrun is
reported as a committed-but-blocked outcome so the caller stops rather than
blindly continuing.

Using the 52,122-row snapshot and the 25,000-row daily soft limit, with the
2 January budget already at 273, this conservative model plans approximately
six days: day 1, 8,026 items; day 2, 8,114 items; day 3, 8,114 items; day 4,
8,114 items; day 5, the remaining 2,727 items plus 7,977 NPCs; and day 6,
the remaining 9,050 NPCs. Estimated daily writes are 24,726; 24,998; 24,998;
24,998; 24,999; and 18,828 respectively. These are planning estimates based
on the currently observed index structure, not a D1 reservation or actual
writes. Any schema/index drift blocks or changes the plan, and other D1
activity can reduce the available budget.

`src/reference-import-sql.js` builds fixed-schema, parameterised UPSERT
statements in the migration column order. Its batch-preparation function
requires a successful, versioned result from `mergeReferenceImportRows`;
raw unmerged snapshot rows are rejected. It validates every bound column and
ID, rejects duplicate IDs and caps each D1 batch at 100 statements. It does
not execute SQL.

`src/reference-import-transaction.js` composes the next step into one
atomic D1 batch: conditionally reserve the daily write budget, create a
run-specific reservation marker, gate every UPSERT on that marker, save the
revision-bound checkpoint, then mark the reservation committed. The budget
update checks the current day, configured soft limit, hard 25,000-row cap,
absence of another active reservation, and the exact previously-read
checkpoint. If a data statement fails, the D1 batch transaction rolls back
the budget reservation and checkpoint together. The result verifier requires
every statement to report exactly one change.

The transaction protocol has in-memory SQLite integration tests covering
successful commit, exhausted budget, stale checkpoint rejection, rollback
on an UPSERT failure, consecutive batches, and snapshot revision rollover.

The reservation carries a persistent run-level state. Each non-final batch
changes it to `running`; the last batch changes it to `completed`. A running
import can resume only with its exact source revision and checkpoint. A
different revision is blocked until the prior run has a completed marker
whose revision matches the stored checkpoint. Only then can the new revision
start at a fresh cursor while compare-and-swapping the old checkpoint. Legacy
`committed` reservations may resume their original revision, but cannot be
assumed complete for a different revision; they require manual reconciliation.

The SQL statement forms were also submitted as read-only `EXPLAIN` queries
against the live test D1; all parsed successfully with `changed_db: false`
and `rows_written: 0`. This was syntax validation only; the transaction
was not executed against D1.

`src/reference-import-executor.js` now orchestrates exactly one bounded
batch: it reads the current budget/config/checkpoint, inspects live index
counts, plans one cost-aware batch, reads only the matching existing rows,
runs the enrichment merge, prepares the guarded transaction and submits one
`D1Database.batch()`. It checks the returned statement changes and observed
`meta.rows_written`; if actual usage exceeds the conservative reservation,
it reports that the batch committed but blocks further automatic work. The
executor is covered by a SQLite-backed D1 binding mock for success, resume,
budget exhaustion, active reservation, stale revision, running-revision lock,
completed-revision rollover, legacy completion safeguards and preservation
of existing Wiki enrichment.

The executor accepts a D1 binding and in-memory snapshot arrays, but it has
not been connected to the deployed Worker or invoked against live test D1.
No rows have been inserted, updated or deleted. The remaining integration
boundary is the secure transfer of a validated private snapshot to a
test-only import runner, plus the required data-use/licensing decision. The
raw snapshot remains in the isolated decoder process and no public artifact
contains decoded records.

## Full import simulation — completed 2 January 2027

The isolated OpenRS2 workflow now runs the complete preflighted snapshot
through `simulateOpenRs2ReferenceImport` after cache decoding. The simulator
uses an ephemeral Node SQLite database with the observed target index layout
and invokes the same `executeNextReferenceImportBatch`,
`mergeReferenceImportRows`, cursor planner, budget reservation, parameterised
UPSERT and checkpoint code used by the test-only executor. It advances the
simulated day only when the budget is exhausted and checks every batch's
reported `meta.rows_written` against its reserved estimate.

The latest full run (#24, workflow run ID 53225262340) completed using cache
2807/build 243 (16 December 2026):
- 35,095 item rows and 17,027 NPC rows; 52,122 total.
- 527 atomic batches, all committed and reconciled in the ephemeral DB.
- Six simulated budget days from a clean simulated daily counter
  (`initialDailyWrites: 0`), with a 25,000-row daily soft limit.
- 143,555 estimated D1 writes and 143,555 observed simulated writes; every
  batch's estimate matched the SQLite-backed mock's observed table+index
  writes.
- Simulated day totals: 8,114 records / 24,998 writes on each of 2–5 January;
  10,744 / 24,999 on 6 January; and 8,922 / 18,564 on 7 January.
- Two existing-data samples were seeded: 25 item rows with synthetic Wiki
  icon/high-alchemy/GE-limit/JSON enrichment, and 25 NPC rows with synthetic
  attributes JSON. All 50 samples retained their pre-existing enrichment
  after the import rehearsal.
- Final item/NPC database counts matched the full snapshot exactly.
- The simulator also confirms the run-level source lock ends as `status: completed` for revision `build-243-cache-2807`. It blocks a different revision while the current run is `running`; after completion, a new revision can start from a fresh cursor and compare-and-swap the previous checkpoint. A regression test covers this rollover.
- Report confirms `liveD1Touched: false` and `rawDataPublished: false`.

The second end-to-end run (#27, workflow run ID 53226394008) completed
successfully after the run-lock lifecycle changes. It repeated the same
52,122-row, 527-batch, six-day result with 143,555 estimated and observed
writes, and ended with the revision lock `completed`.

This is a full import-path rehearsal, not a test-D1 import. The simulator
starts with a clean daily budget; it does not read or reserve the live D1
counter. The current test D1's last read-only budget check was 273 writes for
2 January 2027. The real test D1 remains unchanged, and the workflow stores
only the metadata report and summary, not decoded game rows.

The run also confirms that the two item indexes, one NPC index and the
`data_meta` key index are accounted for in the daily write estimates. The
consecutive-batch regression test caught and fixed a SQLite JSON numeric-type
guard that had blocked the second same-day batch; the guard now accepts
integer-valued JSON stored as either SQLite integer or real while rejecting
fractional write counts.

## Reboxed static source and enrichment overlay — validated 2 January 2027

A separate source-validation workflow (#7, run ID `53297775626`) completed
against immutable Reboxed export commits. It verifies two distinct roles:
the OpenRS2 cache remains the broad canonical item/NPC source, while
`RSPSApp/osrsreboxed-db` is a Wiki-derived supplemental enrichment candidate.

Pinned exports:
- Items commit `c8fe4879a7822448e7d9c187ff62311359413231`, dated
  19 December 2026; 16,945 rows, including 1,030 incomplete records (6.08%).
  Per-record `last_updated` spans 5 August 2021 to 19 December 2026.
- Monsters commit `92ab427c3fbdc5ab03125d37ab8c1c00c3979245`, dated
  1 January 2027; 3,959 rows, including 3,853 incomplete records (97.32%).
  Only 106 NPC records are marked complete; per-record dates span
  18 October 2025 to 1 January 2027.

Both exports passed schema-contract preflight (170 item chunks and 40 NPC
chunks of at most 100). The mechanical importer rehearsal completed 212
ephemeral SQLite batches across three simulated days; estimated and observed
writes matched exactly at 60,449. All 25 seeded item enrichment samples and
25 NPC attribute samples survived. No live D1 binding was used, and no raw
source data was uploaded or published.

The high NPC incompleteness rate means Reboxed is **not suitable as a
standalone canonical NPC replacement**. Added
`src/reboxed-enrichment-overlay.js` and tests to prepare update-only Wiki
enrichment over existing canonical rows. It skips unmatched IDs and hard
checks zero inserts. Incomplete NPC rows preserve existing combat values and
attributes; explicit cache sentinel `combatLevel: -1` still clears a stale
combat level. The overlay helper is pure and review-only; no D1 reads/writes
are connected to it.

The main regression suite most recently passed CI #553 (run ID
`53297756513`): 374 tests passed, 0 failed, production build and versioned
archive upload succeeded. The full Reboxed source validation (#7) and
OpenRS2 snapshot workflow #28 (run ID `53297750859`) also completed
successfully.

These validation runs do not establish permission for commercial redistribution.
The Reboxed exports are Wiki-derived and remain behind the licensing review
gate. No test D1 import or Worker integration was performed.

## Stable test Worker smoke check — 2 January 2027

The read-only GitHub Actions smoke workflow #2 (run ID `53298920829`)
successfully checked the stable test Worker from a clean GitHub runner:
- `GET /`: 200, HTML response (4,883 bytes).
- `GET /api/data/health`: 401 with `adminRequired: true`.
- `GET /api/data/knowledge`: 401 with `adminRequired: true`.

The two data endpoints are admin-gated, so their unauthenticated 401
responses are the expected negative-auth result, not a public API outage.
The workflow records only status, content type, byte count, redirect state
and top-level JSON keys; it does not log response values or credentials.
It performs GET requests only and confirms `writesPerformed: false`,
`adminRoutesAccessed: false`, `syncEndpointInvoked: false`,
`d1Modified: false`, and `deployed: false`.

This verifies the homepage and unauthenticated denial on these two GET routes.
It does **not** verify successful admin authentication or prove that
`POST /api/data/sync` requires a valid admin session. That write endpoint was
not invoked; POST protection remains a sign-off blocker.

## Phase B acceptance status

The isolated data-quality, resilience, cache-decoding, import-preflight,
enrichment-merge, budget-planning, transaction, executor and supplemental
source-overlay modules are implemented and CI-verified. Latest Phase B push
validation run #562 (workflow run ID `53298920777`), head
`61915319d44a4677c0a17801e52f4601198b6c18`, passed 376 tests, zero failed,
with the production build, versioned archive packaging and archive upload.
The OpenRS2 snapshot workflow #28 and Reboxed source workflow #8 both completed
successfully with metadata-only reports and no live D1 writes. The stable
test Worker read-only smoke workflow #2 also passed, confirming homepage 200
and admin-gated 401 responses on the health and knowledge GET routes.

The public decoder's MIT licence covers its source code, not a blanket
right to redistribute the decoded OSRS cache data. The upstream project says
it does not bundle or redistribute game data; Jagex's March 2026 terms reserve
IP rights in Jagex data and restrict use/distribution, while its fan-site
rules require compliance with the terms and permission for content copied
from Jagex websites. This does not settle all legal treatment of factual
cache-derived fields, so the safe decision is to keep the decoded payload
ephemeral and private pending a documented data-use review. No raw data is
included in public artifacts or source commits.

The phase is **not ready for sign-off or deployment** until all of the
following are completed:
1. Agree the legal/data-use basis before decoded cache data is promoted to
   any public-facing database or artifact.
2. Establish a private, authenticated transfer from the isolated snapshot
   builder to a dedicated test-only import runner; test the executor against
   the actual test D1 binding without involving production.
3. Resolve the missing D1 migration ledger through manual reconciliation;
   the schema comparison alone does not prove historical migration order.
4. Migrate admin credentials to Cloudflare secrets and enforce authenticated
   admin access on every data-sync/write route, including the public sync
   endpoint.
5. Integrate the Phase B modules through a narrowly scoped Worker patch and
   run independent test-environment API/admin smoke checks.
6. Repeat all checks after integration and obtain explicit approval before
   any production merge or deployment.

The deployed Worker is monolithic and the available GitHub edit mechanism
replaces the whole file. The Worker was therefore deliberately left
untouched rather than risking unrelated code. In particular, the integration
path remains blocked; no Discord code was inspected or changed.
