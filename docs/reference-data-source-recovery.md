# Reference-data source recovery assessment — 1 January 2027

## Decision

Do not treat the existing OSRSBox static feeds or their recent repository activity as proof that the core combat dataset is current. The current test database shows a real reference-data recovery problem, but blindly retrying the same bulk endpoints or importing an old snapshot would make the platform less trustworthy.

The recommended direction is a cache-derived core-data pipeline, with separate, explicitly licensed enrichment feeds for facts that do not exist in the game cache. This is a source-selection decision only; no production or test ingestion was run while preparing this assessment.

## What was checked

### Existing OSRSBox source

The upstream `osrsbox/osrsbox-db` README documents bulk static JSON exports and the separate `api.osrsbox.com` REST API. The REST README describes 25 records per page and roughly 897 pages for its item collection at the time that README was written. The API therefore needs bounded, resumable paging rather than one huge request, and its documentation is not evidence that the live API is healthy today.

A direct repository sample of item ID 4151 (Abyssal whip) from the maintained `RSPSApp/osrsreboxed-db` fork reports `last_updated: 2024-10-01`. The fork's current README says its fork-specific additions are JSON-only; the latest commit inspected on 1 January 2027 updated NPC drop exports and their parser/tests, not the core item sample. A fresh repository commit therefore does not imply that every source dataset was refreshed.

The prior test-D1 audit recorded HTTP 502/530 failures across the OSRSBox bulk/static fallback paths. Those paths remain unverified as a dependable recovery source.

Relevant repositories:
- https://github.com/osrsbox/osrsbox-db
- https://github.com/osrsbox/osrsbox-api
- https://github.com/RSPSApp/osrsreboxed-db
- Sample item record: https://github.com/RSPSApp/osrsreboxed-db/blob/master/docs/items-json/4151.json

### Cache-derived alternative

The `osrs-api/osrs-api` project is a promising alternative for the core game data. It decodes the current OSRS cache obtained from OpenRS2 rather than relying on an old static export. Its README describes automatic revision checks every six hours and endpoints for items, NPCs, objects, game tables, quests, spells, prayers, skills and Slayer. The inspected release commit was dated 20 December 2026.

Its cache survey (`SPIKE.md`, dated 17 December 2026) records a complete cache revision built on 16 December 2026 and reports:
- 35,096 items and 17,028 NPCs decoded.
- Approximately 790 MB peak RSS when decoding the full cache; the notes require memory discipline and processing one type at a time.
- Item combat fields such as attack, defence, melee strength, prayer and ranged strength mapped from cache params, with reported comparison agreement generally in the 75–97% range against Wiki rows depending on the field.
- NPC combat levels, hitpoints, combat stats and attack speed are available from cache fields/params, again with measured comparison agreement generally above 90% for the listed fields.

The cache does **not** contain several important OSRS Hub enrichment fields: NPC drop tables, NPC max hits, poison/venom/freeze immunities or resistances, elemental weaknesses, GE buy limits, respawn times or NPC spawn locations. Those need separate evidence-backed sources; they must not be silently inferred from cache values.

The API project itself is not a drop-in Cloudflare Worker service. Its documented self-host needs at least 1 GB memory and roughly 360 MB disk, with a separate decode process. The repository's MIT licence covers its source code; its README explicitly says game data is not bundled or redistributed and is decoded from the OpenRS2 cache. The MIT code licence should not be represented as a licence for Jagex game content.

Relevant project files:
- https://github.com/osrs-api/osrs-api
- https://github.com/osrs-api/osrs-api/blob/main/SPIKE.md
- https://github.com/osrs-api/osrs-api/blob/main/LICENSE

### Market prices

The OSRS Wiki real-time prices service remains the appropriate source for market prices and trade-volume observations, not for combat equipment stats or monster intelligence. Its official documentation describes the API base at `prices.runescape.wiki/api/v2/osrs` and the `/latest` endpoint; the market-volume adapter in this branch separately validates the `/1h` feed before allowing volume-based signals.

Official API documentation:
- https://oldschool.runescape.wiki/w/RuneScape:Real-time_Prices

## Licensing and commercial-use gate

The OSRSBox README describes its code as GPLv3 and states that Wiki-sourced item/monster metadata is subject to the OSRS Wiki's CC BY-NC-SA 3.0 terms. The OSRSBox repository's code licence does not override those data terms. Because OSRS Hub may be monetised, do not assume that Wiki-derived fields or datasets can be redistributed in a commercial product; resolve permission/licensing before importing or publishing those fields.

The cache-derived project's MIT source licence also does not grant rights over Jagex's game assets or cache content. Keep code licensing and game-data rights as separate decisions.

## Existing archive/storage path

`scripts/archive-osrsbox.mjs` creates a versioned ZIP of the OSRSBox **source repository** and a checksum manifest. It does not transform that snapshot into fresh D1 reference records; the script itself says the searchable website database is populated separately by the ingestion Worker.

The optional R2 upload in that script targets `osrshub-osrs-archive`. A read-only Cloudflare account check returned error 10042, “Please enable R2 through the Cloudflare Dashboard.” R2 is therefore not currently available in this account. No R2 subscription, bucket or storage resource was created or enabled. Do not assume that an R2 archive target exists.

## Reboxed static export re-check — 2 January 2027

A newer static candidate was identified after the initial source assessment:
`RSPSApp/osrsreboxed-db`. Its README explicitly says this fork updates the
JSON data only and that the other upstream APIs are not maintained in this
fork. The recovery path should therefore use its static JSON exports, not its
REST API.

GitHub path-specific commit history shows:
- `docs/items-complete.json`: latest inspected export commit
  `c8fe4879a7822448e7d9c187ff62311359413231`, dated 19 December 2026.
  The commit message describes updates to alchemy values for several items.
- `docs/monsters-complete.json`: latest inspected export commit
  `92ab427c3fbdc5ab03125d37ab8c1c00c3979245`, dated 1 January 2027.
  The commit message describes fixes to monster variants with colour tags.
- `docs/prayers-complete.json` is also present in the repository.

The source repository's README says the fork adds/maintains JSON exports and
documents separate NPC drop, immunity, max-hit, interaction, shop and other
exports. This is a better current candidate than the original OSRSBox static
exports, whose item record 4151 still has `last_updated: 2021-08-05` and
whose complete item export's latest inspected commit is 30 September 2021.
The Reboxed Abyssal whip record currently says `last_updated: 2024-10-01`,
and the inspected monster sample says `last_updated: 2025-10-18`; a recent
complete-export commit does not mean every record itself changed recently.
The source check therefore reports both commit timestamps and the range and
coverage of per-record `last_updated` values instead of treating the export
commit date as proof that every row is fresh.

Added `src/reboxed-reference-adapter.js` and regression tests. The adapter:
- accepts keyed static item/NPC JSON exports and requires each key to match
  the record's numeric ID;
- explicitly excludes ID-zero records because the current target D1 primary
  keys require positive IDs;
- strips embedded base64 item icons rather than copying image blobs into D1
  rows or `data_json`, allowing the merge policy to retain existing icons;
- removes optional fields from records marked `incomplete: true`, allowing
  the enrichment merge to preserve existing non-null fields instead of
  replacing them with partial values; and
- reports source commit provenance, incomplete-record counts, icon omission
  counts and per-record update-date coverage.

Added `scripts/run-reboxed-source-check.mjs` and
`.github/workflows/reboxed-source-check.yml`. The workflow checks out the
two exports at their separate immutable commit SHAs, parses and validates
the full JSON objects, runs both migration-contract preflights, and rehearses
the complete import executor against ephemeral SQLite. It retains only file
checksums, commit metadata, counts and simulation totals in the job summary;
it does not upload raw records, contact D1, or deploy a Worker.

This remains a **candidate source validation**, not permission to publish or
commercially redistribute the records. These are Wiki-derived exports and
the existing CC BY-NC-SA / commercial-use gate still applies. Do not connect
this source to the deployed Worker or public D1 until that licensing decision
is resolved and the separate test-only integration is reviewed.

## Recommended recovery architecture

1. **Core data builder:** run the cache decoder in a bounded scheduled GitHub Actions job or another isolated Node environment. Use `src/openrs2-cache.js` to validate the OpenRS2 metadata (live English OSRS, valid disk store, matching complete index/group counts, real UTC timestamp and valid game build) and select the newest complete revision by game build then archive ID. Decode only that selected revision, process one data family at a time, and emit a decoder completion result for every required dataset family, bound to the selected cache ID and build. Do not run the decoder inside the Cloudflare Worker.
2. **Test-only importer:** feed validated, versioned output into test D1 through a private CI-to-D1 route or a reviewed importer with explicit credentials. Use `src/openrs2-reference-import.js` for the cache-backed flow. It selects the latest complete OpenRS2 cache by game build then ID, checks the decoder revision matches it and requires the decoder's explicit completion result for every required family. Pass the decoder output through `src/openrs2-entity-adapter.js`, which maps the actual item/NPC entity shape, retains original source data and typed relationships, and verifies relationship references. Then use `src/reference-import-prepare.js` to measure the adapted arrays, run timestamp/freshness/checksum gates and prepare the review-only item/NPC import plan. The plan requires a read-only table-column inspection, rejects schema drift and malformed/duplicate records, maps missing optional data to unknown, and emits batches no larger than 100 rows. None of these helpers writes to D1. Then validate cross-dataset relationships and a read-only dry-run diff. Keep batches bounded, resumable and idempotent. Record source revision, import time, row counts, checksums and validation failures. Preserve existing rows until the replacement snapshot is fully validated.
3. **Enrichment layer:** keep cache-derived facts separate from Wiki-derived facts. Add drop tables, max hits, immunities, weaknesses and other Wiki-only properties only after both data coverage and commercial-use rights are resolved. Missing values must remain unknown rather than being filled with guesses.
4. **Market layer:** continue using the OSRS Wiki Prices API for live prices/volume only, with a descriptive User-Agent, freshness checks, coverage gates and the existing retry/cancellation safeguards.
5. **Promotion gates:** compare counts and representative records against the existing schemas; require complete source snapshots, integrity checks and a read-only dry-run diff before any D1 write. Reconcile the missing migration ledger separately. No production promotion is implied.

## Isolated snapshot builder added on 1 January 2027

The Phase B branch now contains a manual/targeted-push GitHub Actions
workflow at `.github/workflows/openrs2-snapshot.yml`. It checks out the
upstream `osrs-api/osrs-api` decoder at pinned commit
`fcaebdb47996a53f7df37fb744fbe8ef9c8434a8`, installs the frozen pnpm
lockfile, and runs the cache decoder on an isolated Ubuntu runner using
Node 24.

The build script selects a complete live English OSRS cache, downloads and
hashes its disk archive, validates archive paths before extraction, executes
the upstream decoder in a separate process, and opens its SQLite output
read-only. The report builder requires exact cache ID/build and decoder
schema version 6, a successful decoder process, clean SQLite integrity and
foreign-key checks, valid item/NPC relation endpoints and canonical snapshot
measurements.

Only a metadata report is retained: cache revision/timestamp, pinned decoder
commit, archive checksum, item/NPC/relation counts and canonical dataset
checksums. Raw decoded records, extracted cache files and the temporary
SQLite database are not uploaded or committed. The workflow has no D1
credentials, does not call a Worker route and does not deploy. This is
deliberate while the commercial-use rights for decoded game data remain
unresolved.

The first full cache download/decode run reached the upstream decoder and
exposed an optional-GameVal assumption: the selected cache had no sprite-name
map for GameVal group 12, and the upstream code attempted to spread the
missing result. A narrow, version-checked patch is now applied only to the
temporary checkout: missing optional name maps for item, NPC, object, sprite,
DB-table and DB-row groups fall back to empty maps. The patch does not create
or infer game facts and aborts if the pinned source no longer matches the
expected expressions.

The initial map failure was outside the required item/NPC data scope.
The compatibility patch now returns immediately after item/NPC/object entity
and relation decoding, leaving optional tables, sprites, guides and maps out
of this first reference-data pipeline. The patch is applied only to the
temporary pinned upstream checkout and fails closed if its expected source
expressions change. The second full cache decode run validates this narrower
core-data path. The first successful core-only decoder execution produced 80,356 upstream
entities and 177,278 source relations. After adaptation it measured 26,269
item records and 11,232 NPC records, retaining 69,186 relations. SQLite
integrity passed, and canonical item/NPC checksums were generated. However,
that run selected OpenRS2 cache 659/build 202 dated 9 December 2021. It is
stale and must not be imported; the report was produced before the freshness
gate was added.

The selector was rejecting newer records because their valid UTC timestamp
used the equivalent `+00:00` form rather than `Z`. It now accepts both,
normalises them, reports rejected-cache reason counts and blocks a cache
older than 30 days before download. The report builder independently enforces
the same 30-day age limit and a five-minute future-skew limit.

The adapter also excludes explicit cache ID-zero sentinel entities and
relationships involving ID zero because the existing D1 import contract
requires positive primary keys. These exclusions are counted in the
metadata-only report; other invalid IDs and unresolved relationship endpoints
still block the snapshot. The regular unit-test/build workflow does not
substitute for the full integration run.

## Game-data licensing boundary — reviewed 2 January 2027

The upstream `osrs-api/osrs-api` decoder repository is MIT-licensed as
software, but that code licence does not itself grant rights in the underlying
Old School RuneScape cache or the data decoded from it. Its own README says
the project does not bundle or redistribute game data; it downloads the
complete cache from OpenRS2 and decodes it locally. See:
https://github.com/osrs-api/osrs-api

Jagex's current Terms & Conditions (dated March 2026) state that Jagex
materials, including information and data, are protected by intellectual
property rights; the licence to use Jagex Products is personal and
non-commercial; and Jagex reserves rights over copying, distribution and
commercial exploitation of its products and associated IP. The RuneScape
fan-site rules welcome independent fan sites but require them to reflect
Jagex's terms and state that content taken from Jagex websites should not be
published without permission. See:
https://legal.jagex.com/docs/terms/terms-and-conditions
https://legal.jagex.com/docs/rules/rules-of-runescape

These documents do not by themselves resolve every legal question about
independently decoding and serving factual cache-derived fields. They do,
however, make it unsafe to assume that the upstream decoder's MIT software
licence also licenses the decoded game data, or that a public fan-site format
automatically authorises commercial redistribution.

**Decision gate:** keep raw cache data and decoded records ephemeral and
private. Do not upload raw data to public GitHub artifacts, bundle it into
the repository, seed production, or promote it into any public-facing D1
table until the data-use basis has been reviewed and, where required,
permission has been obtained. The current workflow retains only metadata,
counts and cryptographic measurements. This is a conservative engineering
boundary, not a legal conclusion.

## Full import rehearsal — completed 2 January 2027

The latest isolated workflow completed the actual cache decode, canonical
measurement, item/NPC migration-schema preflight and a 52,122-row import
rehearsal. The rehearsal used the shared Phase B executor and transaction
modules against an ephemeral SQLite database with the observed item, NPC and
metadata index structure.

It committed and verified 527 simulated batches over six simulated days.
The 35,095 item and 17,027 NPC counts reconciled with the final ephemeral
tables; estimated D1 writes (143,555) exactly matched observed simulated
writes; and 25 seeded item plus 25 seeded NPC enrichment samples all survived.
No live D1 connection was used by the simulator, and no raw data was uploaded
or committed. The report explicitly records `liveD1Touched: false` and
`rawDataPublished: false`. The final simulation also verifies the run-level
source lock ends as `completed` for the selected cache revision. A different
revision is refused while an import is `running`; a completed run permits a
new revision to start from a clean cursor. The regression suite covers both
the lock and the completed-revision rollover.

The schedule used `initialDailyWrites: 0` as a clean baseline. It is a
simulation, not a live budget reservation, and does not change the read-only
test-D1 count of 273 writes most recently observed on 2 January 2027.

## Reboxed as an enrichment overlay, not a replacement core feed

The full pinned-source validation now succeeds (workflow run #7,
ID `53297775626`, 2 January 2027). Its report records:
- 16,945 item records (1,030 marked incomplete; 6.08%).
- 3,959 NPC records (3,853 marked incomplete; 97.32%).
- Every record has a valid per-record `last_updated` date, but the oldest
  unchanged item date is 5 August 2021 and the oldest monster date is
  18 October 2025. Latest record dates are 19 December 2026 and 1 January
  2027 respectively.
- The item adapter omits embedded base64 icons for 16,889 records.
- Both full source arrays passed the repository migration-contract import
  preflight: 170 item chunks and 40 NPC chunks of at most 100 records.
- The mechanical importer rehearsal completed 212 simulated batches in three
  simulated days; estimated D1 writes (60,449) matched observed SQLite-backed
  writes (60,449), and all 50 synthetic enrichment samples were preserved.
- The run reports `liveD1Touched: false` and `rawDataPublished: false`.

The high NPC incompleteness rate changes the recommended source role. Reboxed
must **not** replace the OpenRS2/cache-derived base NPC dataset. It should be
treated as a Wiki-derived enrichment candidate only. Its 3,853 incomplete NPC
records are explicitly non-authoritative for stats and should never create
sparse new core NPC rows. The current source validation rehearsal only proves
the generic importer can process the normalized export; it is not a production
recommendation to import every Reboxed record as a new core row.

Added `src/reboxed-enrichment-overlay.js`, which accepts normalized Reboxed
rows plus a matching canonical dataset read from D1 and produces updates for
matching IDs only. Unmatched Reboxed IDs are counted and skipped; insert count
is hard-checked at zero. Incomplete NPC records can add supplemental
non-null JSON fields but preserve existing combat stats and attributes. A
separate regression test ensures an explicit cache combat-level sentinel
(`-1`) still clears a stale numeric level rather than being treated as
ordinary missing information.

This helper is a pure, review-only planner. It does not query D1, execute
writes, or bypass the outstanding data-use/licensing gate. A real overlay
runner must still fetch canonical rows in bounded batches, respect the
actual test D1 index-aware daily budget, and write only after licensing and
test-only integration are approved.

## Prayer export suitability check — 2 January 2027

The same Reboxed repository contains `docs/prayers-complete.json`, but its
path-specific GitHub history is old: the latest inspected commit is
`aa863fc3ac1b3d447859dab9a194ed2515ae35c9`, dated 25 April 2021. The export
does contain prayer name, description, drain rate, requirements, bonuses,
Wiki URL and embedded base64 icon data, but it is not a fresh 2027 source.
Its icons also require separate image/licensing handling. It is therefore
**not selected as a current prayer feed** and must not be used to repopulate
the empty `osrs_prayer_data` table without a newer validated source.

The current migration target `osrs_prayer_data` has only
`prayer_id`, `name`, `data_json` and `updated_at`; the Reboxed export can
be represented in JSON mechanically, but schema compatibility does not
overcome the five-year source-age issue or the Wiki-derived licensing gate.

## Status after this review

- No D1 rows were inserted, updated or deleted during this review.
- No migration was run and no source sync endpoint was invoked.
- No Worker, deployment config, production resource, or live route was changed.
- The stable test website remains user-confirmed as loading on iPhone, but live API/admin-route verification remains outstanding.
- This assessment does not resolve the monolithic Worker integration boundary; a narrowly scoped patch mechanism is still required before live ingestion can safely be enabled.
