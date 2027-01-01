import test from 'node:test';
import assert from 'node:assert/strict';
import { auditMigrationState } from '../src/migration-audit.js';

const migrations = [
  'migrations/0001_auth.sql',
  'migrations/0002_osrs_data_platform.sql',
  'migrations/0003_intelligence_brain.sql',
  'migrations/0004_full_osrs_intelligence.sql',
  'migrations/0005_d1_safe_writer.sql',
  'migrations/0006_overnight_price_history.sql',
];

test('blocks automatic migration replay when ledger is absent but schema is present', () => {
  const report = auditMigrationState({
    migrationFiles: migrations,
    trackingTableExists: false,
    schemaObjects: ['users', 'osrs_items', 'market_price_history'],
    expectedObjectsByMigration: {
      '0001_auth': ['users'],
      '0002_osrs_data_platform': ['osrs_items'],
      '0006_overnight_price_history': ['market_price_history'],
    },
  });

  assert.equal(report.status, 'tracking_missing_schema_already_present');
  assert.equal(report.safeToApplyAutomatically, false);
  assert.equal(report.requiresManualReconciliation, true);
  assert.deepEqual(report.schemaPresentForPending, [
    { migration: '0001_auth', present: ['users'] },
    { migration: '0002_osrs_data_platform', present: ['osrs_items'] },
    { migration: '0006_overnight_price_history', present: ['market_price_history'] },
  ]);
});

test('identifies unrecorded migration files without authorizing automatic DDL', () => {
  const report = auditMigrationState({
    migrationFiles: migrations,
    trackingTableExists: true,
    appliedMigrationNames: ['0001_auth', '0002_osrs_data_platform'],
    schemaObjects: ['users', 'osrs_items'],
    expectedObjectsByMigration: {
      '0003_intelligence_brain': ['osrs_combat_profiles'],
      '0004_full_osrs_intelligence': ['osrs_bosses'],
      '0005_d1_safe_writer': [],
      '0006_overnight_price_history': ['market_price_history'],
    },
  });

  assert.equal(report.status, 'migration_drift');
  assert.deepEqual(report.pendingMigrations, [
    '0003_intelligence_brain',
    '0004_full_osrs_intelligence',
    '0005_d1_safe_writer',
    '0006_overnight_price_history',
  ]);
  assert.equal(report.safeToApplyAutomatically, false);
  assert.equal(report.requiresManualReconciliation, true);
});

test('flags migrations whose expected schema objects already exist but are unrecorded', () => {
  const report = auditMigrationState({
    migrationFiles: ['0006_overnight_price_history.sql'],
    trackingTableExists: true,
    appliedMigrationNames: [],
    schemaObjects: ['market_price_history'],
    expectedObjectsByMigration: {
      '0006_overnight_price_history': ['market_price_history'],
    },
  });

  assert.equal(report.status, 'migration_drift');
  assert.equal(report.safeToApplyAutomatically, false);
  assert.equal(report.requiresManualReconciliation, true);
});

test('flags applied ledger entries missing from the current repository', () => {
  const report = auditMigrationState({
    migrationFiles: ['0001_auth.sql'],
    trackingTableExists: true,
    appliedMigrationNames: ['0001_auth.sql', '0999_removed.sql'],
  });
  assert.deepEqual(report.unknownAppliedMigrations, ['0999_removed']);
  assert.equal(report.safeToApplyAutomatically, false);
});

test('normalizes paths and sql suffixes while preserving duplicate detection', () => {
  const report = auditMigrationState({
    migrationFiles: ['migrations/0001_auth.sql'],
    trackingTableExists: true,
    appliedMigrationNames: ['0001_auth.sql'],
  });
  assert.equal(report.status, 'in_sync');
  assert.equal(report.safeToApplyAutomatically, false);
  assert.equal(report.requiresManualReconciliation, false);
  assert.throws(() => auditMigrationState({
    migrationFiles: ['0001_auth.sql', 'migrations/0001_auth.sql'],
    trackingTableExists: false,
  }), /duplicates/);
});

test('requires explicit tracking-table state and well-formed arrays', () => {
  assert.throws(() => auditMigrationState({ migrationFiles: migrations }), /explicitly true or false/);
  assert.throws(() => auditMigrationState({ migrationFiles: null, trackingTableExists: false }), /must be an array/);
  assert.throws(() => auditMigrationState({
    migrationFiles: ['0001_auth.sql'],
    trackingTableExists: false,
    expectedObjectsByMigration: { '0001_auth': 'users' },
  }), /must be an array/);
});
