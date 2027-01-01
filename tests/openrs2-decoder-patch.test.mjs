import test from 'node:test';
import assert from 'node:assert/strict';
import { patchOptionalOpenRs2GameValGroups } from '../src/openrs2-decoder-patch.js';

const fixture = `const names: InternalNames = {
    item: await GameVal.all(cache, ITEM_GAMEVAL_GROUP as GameValID),
    npc: await GameVal.all(cache, NPC_GAMEVAL_GROUP as GameValID),
    object: await GameVal.all(cache, OBJECT_GAMEVAL_GROUP as GameValID),
  };
  const decoded = buildEntities(items, await NPC.all(cache), await Obj.all(cache), names);
  const spriteNames = new Map([...(await GameVal.all(cache, SPRITE_GAMEVAL_GROUP as GameValID))].map(([id, { name }]) => [id, name]));
  const tables = buildTables();`;

test('adds empty-map fallbacks for optional item, NPC and object name groups', () => {
  const result = patchOptionalOpenRs2GameValGroups(fixture);
  assert.match(result, /item: \(await GameVal\.all\(cache, ITEM_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /npc: \(await GameVal\.all\(cache, NPC_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /object: \(await GameVal\.all\(cache, OBJECT_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
});

test('returns after core entity decoding and skips unrelated tables, sprites and maps', () => {
  const result = patchOptionalOpenRs2GameValGroups(fixture);
  assert.match(result, /return \{ \.\.\.decoded, tables: EMPTY_TABLES \};/);
  assert.ok(result.indexOf('return { ...decoded, tables: EMPTY_TABLES };') < result.indexOf('const spriteNames'));
});

test('fails closed if the pinned upstream decoder source changes unexpectedly', () => {
  assert.throws(() => patchOptionalOpenRs2GameValGroups('export async function decodeCache() {}'), /Expected exactly one unpatched decoder expression/);
});
