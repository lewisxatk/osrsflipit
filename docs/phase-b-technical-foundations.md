# Phase B — Technical Foundations

This document records the reusable safeguards added on the isolated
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

Use it for idempotent upstream reads only. Do not use it to replay POSTs,
database writes, or other mutating operations. Keep per-source retry settings
conservative and avoid concurrent retry storms.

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
- The 25,000 figure is an internal safety ceiling, not the platform quota.
  Reconcile actual rolling usage before changing it.

Cloudflare documents that indexes can add rows-written accounting and that
query metadata exposes rows written:
https://developers.cloudflare.com/d1/platform/pricing/
https://developers.cloudflare.com/d1/observability/metrics-analytics/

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

No remote migration, test database reset, stable test deployment, production
deployment or production merge is implied by the presence of these modules.
