/**
 * Normalize Cloudflare D1 write metadata and apply a fail-closed soft budget.
 *
 * D1's meta.rows_written is the authoritative per-query usage figure; it can
 * include index writes, so row-count guesses based only on inserted table rows
 * are not a substitute. Missing metadata stays unknown rather than becoming 0.
 */

/**
 * Return the exact D1 rows_written count, or null when it is unavailable.
 * Accepts either one query result or its metadata object.
 */
export function readD1RowsWritten(resultOrMeta) {
  const meta = resultOrMeta?.meta ?? resultOrMeta;
  const value = meta?.rows_written ?? meta?.rowsWritten;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Aggregate a D1 batch without silently counting missing query metadata as zero.
 */
export function aggregateD1WriteUsage(results) {
  if (!Array.isArray(results)) {
    throw new TypeError('D1 batch results must be an array.');
  }

  let knownRowsWritten = 0;
  let observedStatements = 0;
  let overflowed = false;

  for (const result of results) {
    const rowsWritten = readD1RowsWritten(result);
    if (rowsWritten === null) continue;
    observedStatements += 1;

    if (overflowed) continue;
    const nextTotal = knownRowsWritten + rowsWritten;
    if (!Number.isSafeInteger(nextTotal)) {
      overflowed = true;
      continue;
    }
    knownRowsWritten = nextTotal;
  }

  const statementCount = results.length;
  const unobservedStatements = statementCount - observedStatements;
  const complete = unobservedStatements === 0 && !overflowed;

  return {
    totalRowsWritten: complete ? knownRowsWritten : null,
    knownRowsWritten: overflowed ? null : knownRowsWritten,
    statementCount,
    observedStatements,
    unobservedStatements,
    complete,
    overflowed,
  };
}

/**
 * Decide whether an estimated write can fit under the configured soft limit.
 * Unknown or invalid inputs fail closed. The caller must use an estimate that
 * accounts for indexes; compare with observed meta.rows_written after execution.
 */
export function evaluateD1WriteBudget({
  dailyRowsWritten,
  plannedRowsWritten,
  softLimit = 25000,
} = {}) {
  const validDaily = Number.isSafeInteger(dailyRowsWritten) && dailyRowsWritten >= 0;
  const validPlanned = Number.isSafeInteger(plannedRowsWritten) && plannedRowsWritten >= 0;
  const validLimit = Number.isSafeInteger(softLimit) && softLimit > 0;

  if (!validDaily || !validPlanned || !validLimit) {
    return {
      allowed: false,
      reason: 'missing_or_invalid_budget_input',
      projectedRowsWritten: null,
      remainingRows: null,
      softLimit: validLimit ? softLimit : null,
    };
  }

  const projectedRowsWritten = dailyRowsWritten + plannedRowsWritten;
  if (!Number.isSafeInteger(projectedRowsWritten)) {
    return {
      allowed: false,
      reason: 'projected_usage_overflow',
      projectedRowsWritten: null,
      remainingRows: null,
      softLimit,
    };
  }

  return {
    allowed: projectedRowsWritten <= softLimit,
    reason: projectedRowsWritten <= softLimit ? 'within_soft_limit' : 'soft_limit_exceeded',
    projectedRowsWritten,
    remainingRows: Math.max(0, softLimit - dailyRowsWritten),
    softLimit,
  };
}
