import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { selectLatestCompleteOpenRs2Cache } from '../src/openrs2-cache.js';
import { buildOpenRs2SnapshotReport } from '../src/openrs2-snapshot-report.js';
import { adaptOpenRs2EntitiesForReferenceImport } from '../src/openrs2-entity-adapter.js';
import { simulateOpenRs2ReferenceImport } from './simulate-openrs2-import.mjs';

const USER_AGENT = 'OSRS Hub reference-data builder (+https://github.com/lewisxatk/osrsflipit)';
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_SOURCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
}
function run(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { ...options, stdio: options.stdio ?? 'inherit' });
    child.once('error', rejectRun);
    child.once('close', code => code === 0 ? resolveRun() : rejectRun(new Error(command + ' exited with code ' + code)));
  });
}
async function downloadArchive(url, destination) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) throw new Error('OpenRS2 disk archive returned HTTP ' + response.status);
  const expectedLength = Number(response.headers.get('content-length'));
  let byteLength = 0;
  const hash = createHash('sha256');
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      byteLength += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(response.body, meter, createWriteStream(destination, { flags: 'wx' }));
  if (Number.isFinite(expectedLength) && expectedLength > 0 && byteLength !== expectedLength) {
    throw new Error('OpenRS2 archive length mismatch: expected ' + expectedLength + ', received ' + byteLength);
  }
  if (byteLength < 1_000_000) throw new Error('OpenRS2 archive is implausibly small (' + byteLength + ' bytes)');
  return { bytes: byteLength, sha256: hash.digest('hex') };
}
function readZipEntries(zipPath) {
  return new Promise((resolveEntries, rejectEntries) => {
    const child = spawn('unzip', ['-Z1', zipPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', rejectEntries);
    child.once('close', code => {
      if (code !== 0) return rejectEntries(new Error('Could not inspect OpenRS2 ZIP: ' + stderr.slice(-1000)));
      resolveEntries(stdout.split(/\r?\n/).filter(Boolean));
    });
  });
}
function validateZipEntries(entries) {
  const files = entries.filter(name => !name.endsWith('/'));
  if (files.length === 0) throw new Error('OpenRS2 archive contains no files.');
  for (const name of files) {
    if (name.includes('\\') || name.startsWith('/') || !/^(?:cache\/)?[A-Za-z0-9_.-]+$/.test(name)) {
      throw new Error('Unsafe or unexpected OpenRS2 archive entry: ' + name);
    }
    const base = name.startsWith('cache/') ? name.slice(6) : name;
    if (!base || base === '.' || base === '..') throw new Error('Unsafe OpenRS2 archive entry: ' + name);
  }
  if (!files.some(name => (name.startsWith('cache/') ? name.slice(6) : name) === 'main_file_cache.dat2')) {
    throw new Error('OpenRS2 archive does not contain main_file_cache.dat2.');
  }
}
function readDecodedDatabase(databasePath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrityRows = db.prepare('PRAGMA integrity_check').all();
    const integrityCheck = integrityRows.length === 1 ? String(integrityRows[0].integrity_check) : 'invalid_result';
    const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all();
    const databaseMeta = Object.fromEntries(
      db.prepare('SELECT key, value FROM meta WHERE key IN (?, ?, ?)').all('cacheId', 'build', 'schema')
        .map(row => [String(row.key), String(row.value)])
    );
    const entities = db.prepare(
      "SELECT type, id, name, kind, data FROM entities WHERE type IN ('item', 'npc') ORDER BY type, id"
    ).all().map(row => ({
      type: String(row.type), id: Number(row.id), name: row.name === null ? null : String(row.name),
      kind: String(row.kind), data: JSON.parse(String(row.data)),
    }));
    const relations = db.prepare(
      "SELECT type, from_id, relation, to_id, condition FROM relations WHERE type IN ('item', 'npc') ORDER BY type, from_id, relation, to_id"
    ).all().map(row => ({
      type: String(row.type), from: Number(row.from_id), relation: String(row.relation), to: Number(row.to_id),
      ...(row.condition === null ? {} : { condition: JSON.parse(String(row.condition)) }),
    }));
    return { databaseMeta, integrityCheck, foreignKeyViolations, entities, relations };
  } finally {
    db.close();
  }
}
async function main() {
  const upstreamServerDir = resolve(requiredEnv('OPENRS2_SERVER_DIR'));
  const upstreamCommit = requiredEnv('OPENRS2_UPSTREAM_COMMIT');
  if (!/^[a-f0-9]{40}$/i.test(upstreamCommit)) throw new Error('OPENRS2_UPSTREAM_COMMIT must be a full commit SHA.');
  const response = await fetch('https://archive.openrs2.org/caches.json', {
    headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error('OpenRS2 caches.json returned HTTP ' + response.status);
  const cacheList = await response.json();
  const recentOsrsCandidates = cacheList
    .filter(cache => cache && cache.game === 'oldschool' && cache.environment === 'live' && cache.language === 'en')
    .sort((left, right) => Number(right.id) - Number(left.id))
    .slice(0, 20)
    .map(cache => ({
      id: cache.id,
      scope: cache.scope,
      timestamp: cache.timestamp,
      diskStoreValid: cache.disk_store_valid,
      indexes: cache.indexes,
      validIndexes: cache.valid_indexes,
      groups: cache.groups,
      validGroups: cache.valid_groups,
      builds: Array.isArray(cache.builds) ? cache.builds.map(build => build.major) : [],
    }));
  console.log('Recent live English OSRS cache metadata: ' + JSON.stringify(recentOsrsCandidates));
  const selection = selectLatestCompleteOpenRs2Cache(cacheList);
  if (!selection.selected) throw new Error('No complete live English OSRS cache was found: ' + JSON.stringify(selection.reasons));
  const rejectedReasonCounts = selection.rejected.reduce((counts, entry) => {
    for (const reason of entry.reasons) counts[reason.code] = (counts[reason.code] ?? 0) + 1;
    return counts;
  }, {});
  console.log('Selected OpenRS2 cache ' + selection.revision.id + ', build ' + selection.revision.build +
    ', timestamp ' + selection.generatedAt + '; rejected ' + selection.rejected.length +
    ' cache entries; rejection reasons: ' + JSON.stringify(rejectedReasonCounts));
  console.log('Recent rejected cache candidates: ' + JSON.stringify(
    selection.rejected
      .filter(entry => Number(entry.cacheId) >= 2500)
      .slice(-30)
      .map(entry => ({
        cacheId: entry.cacheId,
        reasons: entry.reasons.map(reason => ({
          code: reason.code,
          field: reason.field,
          ...(reason.code === 'cache_timestamp_invalid' ? { value: reason.value } : {}),
        })),
      }))
  ));
  const sourceAgeMs = Date.now() - Date.parse(selection.generatedAt);
  if (sourceAgeMs > MAX_SOURCE_AGE_MS) {
    throw new Error('Latest eligible OpenRS2 cache is stale by ' + sourceAgeMs +
      ' ms (maximum ' + MAX_SOURCE_AGE_MS + ' ms). Rejected candidate reasons: ' +
      JSON.stringify(rejectedReasonCounts));
  }
  if (sourceAgeMs < -MAX_FUTURE_SKEW_MS) {
    throw new Error('Latest eligible OpenRS2 cache timestamp is too far in the future by ' +
      (-sourceAgeMs) + ' ms.');
  }

  const workDir = await mkdtemp(join(tmpdir(), 'osrshub-openrs2-'));
  const cacheDir = join(workDir, 'cache');
  const databasePath = join(workDir, 'osrs-decoded.db');
  const archivePath = join(workDir, 'disk.zip');
  const reportPath = resolve(process.env.OPENRS2_REPORT_PATH ?? 'openrs2-snapshot-report.json');
  try {
    await mkdir(cacheDir, { recursive: true });
    const archiveUrl = 'https://archive.openrs2.org/caches/' + selection.selected.scope + '/' + selection.selected.id + '/disk.zip';
    const archive = await downloadArchive(archiveUrl, archivePath);
    validateZipEntries(await readZipEntries(archivePath));
    await run('unzip', ['-j', '-q', archivePath, '-d', cacheDir]);
    const cacheDataStat = await stat(join(cacheDir, 'main_file_cache.dat2'));
    if (cacheDataStat.size <= 0) throw new Error('Extracted OpenRS2 cache data file is empty.');
    await rm(archivePath, { force: true });

    await run('pnpm', ['exec', 'tsx', 'src/load.ts', cacheDir, databasePath,
      String(selection.revision.id), String(selection.revision.build)], {
      cwd: upstreamServerDir,
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' },
    });

    const decoded = readDecodedDatabase(databasePath);
    const result = buildOpenRs2SnapshotReport({
      selection, ...decoded, decoderExitCode: 0, upstreamCommit,
    });
    if (!result.accepted) {
      throw new Error('OpenRS2 snapshot report blocked at ' + result.stage + ': ' +
        JSON.stringify({ reasons: result.reasons, sourceSelection: result.sourceSelection }));
    }

    const adapted = adaptOpenRs2EntitiesForReferenceImport({
      entities: decoded.entities,
      relations: decoded.relations,
    });
    if (!adapted.accepted) {
      throw new Error('OpenRS2 simulation adaptation failed: ' + JSON.stringify(adapted.reasons));
    }
    const simulationInitialWrites = Number(process.env.OPENRS2_SIMULATION_INITIAL_DAILY_WRITES ?? 0);
    const simulationSoftLimit = Number(process.env.OPENRS2_SIMULATION_DAILY_SOFT_LIMIT ?? 25000);
    const importSimulation = await simulateOpenRs2ReferenceImport({
      items: adapted.items,
      npcs: adapted.npcs,
      revision: 'build-' + selection.revision.build + '-cache-' + selection.revision.id,
      nowMs: Date.now(),
      initialDailyWrites: simulationInitialWrites,
      softLimit: simulationSoftLimit,
      batchSize: 100,
      seedExistingEnrichmentCount: 25,
    });
    if (!importSimulation.accepted || importSimulation.status !== 'complete' ||
        importSimulation.liveD1Touched !== false || importSimulation.rawDataPublished !== false) {
      throw new Error('OpenRS2 full import simulation failed: ' + JSON.stringify(importSimulation));
    }
    result.report.importSimulation = importSimulation;
    result.report.archive = archive;
    result.report.generatedAt = new Date().toISOString();
    await writeFile(reportPath, JSON.stringify(result.report, null, 2) + '\n', { flag: 'wx' });
    console.log('OpenRS2 metadata-only snapshot report:');
    console.log(JSON.stringify(result.report, null, 2));
    console.log('Report written to ' + reportPath + '; no decoded game records were uploaded or committed.');
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
