function normalizeMigrationName(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const name = value.trim().split('/').at(-1);
  return name.endsWith('.sql') ? name.slice(0, -4) : name;
}

/**
 * Compare repository migration filenames with D1's migration ledger and
 * observed schema objects. This is an audit/planning helper only: it never
 * executes SQL or assumes that a present table proves a migration fully ran.
 */
export function auditMigrationState({
  migrationFiles,
  trackingTableExists,
  appliedMigrationNames = [],
  schemaObjects = [],
  expectedObjectsByMigration = {},
} = {}) {
  if (!Array.isArray(migrationFiles)) {
    throw new TypeError('migrationFiles must be an array.');
  }
  if (typeof trackingTableExists !== 'boolean') {
    throw new TypeError('trackingTableExists must be explicitly true or false.');
  }
  if (!Array.isArray(appliedMigrationNames) || !Array.isArray(schemaObjects)) {
    throw new TypeError('appliedMigrationNames and schemaObjects must be arrays.');
  }

  const normalizeList = (values, label) => {
    const normalized = values.map(normalizeMigrationName);
    if (normalized.some(value => value === null)) {
      throw new TypeError(`${label} entries must be non-empty strings.`);
    }
    if (new Set(normalized).size !== normalized.length) {
      throw new Error(`${label} contains duplicates.`);
    }
    return normalized;
  };

  const migrations = normalizeList(migrationFiles, 'migrationFiles').sort();
  const applied = normalizeList(appliedMigrationNames, 'appliedMigrationNames').sort();
  const schema = new Set(normalizeList(schemaObjects, 'schemaObjects'));

  const expectedObjectsFor = migration => {
    const configured = expectedObjectsByMigration[migration] ?? [];
    if (!Array.isArray(configured)) {
      throw new TypeError(`Expected schema objects for ${migration} must be an array.`);
    }
    return configured.map(value => {
      if (typeof value !== 'string' || value.trim() === '') {
        throw new TypeError(`Expected schema object for ${migration} must be a non-empty string.`);
      }
      return value.trim();
    });
  };

  const repositorySet = new Set(migrations);
  const appliedSet = new Set(applied);
  const pending = migrations.filter(name => !appliedSet.has(name));
  const unknownApplied = applied.filter(name => !repositorySet.has(name));
  const schemaPresentForPending = pending.flatMap(migration => {
    const present = expectedObjectsFor(migration).filter(objectName => schema.has(objectName));
    return present.length ? [{ migration, present }] : [];
  });

  if (!trackingTableExists) {
    return {
      status: schemaPresentForPending.length ? 'tracking_missing_schema_already_present' : 'tracking_missing',
      trackingTableExists: false,
      repositoryMigrations: migrations,
      appliedMigrations: [],
      pendingMigrations: migrations,
      unknownAppliedMigrations: [],
      schemaPresentForPending,
      automaticApplyAllowed: false,
      requiresManualReconciliation: true,
    };
  }

  const clean = pending.length === 0 && unknownApplied.length === 0 &&
    schemaPresentForPending.length === 0;

  return {
    status: clean ? 'in_sync' : 'migration_drift',
    trackingTableExists: true,
    repositoryMigrations: migrations,
    appliedMigrations: applied,
    pendingMigrations: pending,
    unknownAppliedMigrations: unknownApplied,
    schemaPresentForPending,
    automaticApplyAllowed: clean || (unknownApplied.length === 0 && schemaPresentForPending.length === 0),
    requiresManualReconciliation: unknownApplied.length > 0 || schemaPresentForPending.length > 0,
  };
}
