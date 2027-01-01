import test from 'node:test';
import assert from 'node:assert/strict';
import { patchOptionalOpenRs2GameValGroups } from '../src/openrs2-decoder-patch.js';

const fixture = `const names: InternalNames = {
    item: await GameVal.all(cache, ITEM_GAMEVAL_GROUP as GameValID),
    npc: await GameVal.all(cache, NPC_GAMEVAL_GROUP as GameValID),
    object: await GameVal.all(cache, OBJECT_GAMEVAL_GROUP as GameValID),
  };
  const spriteNames = new Map([...(await GameVal.all(cache, SPRITE_GAMEVAL_GROUP as GameValID))].map(([id, { name }]) => [id, name]));
  const tables = {
    ...buildDbTables(
      await DBTable.all(cache),
      await DBRow.all(cache),
      await GameVal.all(cache, DBTABLE_GAMEVAL_GROUP as GameValID),
      await GameVal.all(cache, DBROW_GAMEVAL_GROUP as GameValID),
    ),
  };`;

test('patches only optional GameVal groups to empty-map fallbacks', () => {
  const result = patchOptionalOpenRs2GameValGroups(fixture);
  assert.match(result, /item: \(await GameVal\.all\(cache, ITEM_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /npc: \(await GameVal\.all\(cache, NPC_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /object: \(await GameVal\.all\(cache, OBJECT_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /const spriteNameEntries = \(await GameVal\.all\(cache, SPRITE_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /\(await GameVal\.all\(cache, DBTABLE_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
  assert.match(result, /\(await GameVal\.all\(cache, DBROW_GAMEVAL_GROUP as GameValID\)\) \?\? new Map\(\)/);
});

test('fails closed if the pinned upstream decoder source changes unexpectedly', () => {
  assert.throws(() => patchOptionalOpenRs2GameValGroups('export async function decodeCache() {}'), /Expected exactly one unpatched decoder expression/);
});
