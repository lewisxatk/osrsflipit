const PATCHES = [
  {
    label: 'item GameVal names',
    before: 'item: await GameVal.all(cache, ITEM_GAMEVAL_GROUP as GameValID),',
    after: 'item: (await GameVal.all(cache, ITEM_GAMEVAL_GROUP as GameValID)) ?? new Map(),',
  },
  {
    label: 'NPC GameVal names',
    before: 'npc: await GameVal.all(cache, NPC_GAMEVAL_GROUP as GameValID),',
    after: 'npc: (await GameVal.all(cache, NPC_GAMEVAL_GROUP as GameValID)) ?? new Map(),',
  },
  {
    label: 'object GameVal names',
    before: 'object: await GameVal.all(cache, OBJECT_GAMEVAL_GROUP as GameValID),',
    after: 'object: (await GameVal.all(cache, OBJECT_GAMEVAL_GROUP as GameValID)) ?? new Map(),',
  },
  {
    label: 'optional sprite GameVal names',
    before: 'const spriteNames = new Map([...(await GameVal.all(cache, SPRITE_GAMEVAL_GROUP as GameValID))].map(([id, { name }]) => [id, name]));',
    after: 'const spriteNameEntries = (await GameVal.all(cache, SPRITE_GAMEVAL_GROUP as GameValID)) ?? new Map();\n  const spriteNames = new Map([...spriteNameEntries].map(([id, { name }]) => [id, name]));',
  },
  {
    label: 'optional DB table GameVal names',
    before: '      await GameVal.all(cache, DBTABLE_GAMEVAL_GROUP as GameValID),',
    after: '      (await GameVal.all(cache, DBTABLE_GAMEVAL_GROUP as GameValID)) ?? new Map(),',
  },
  {
    label: 'optional DB row GameVal names',
    before: '      await GameVal.all(cache, DBROW_GAMEVAL_GROUP as GameValID),',
    after: '      (await GameVal.all(cache, DBROW_GAMEVAL_GROUP as GameValID)) ?? new Map(),',
  },
];

/** Apply narrow, version-checked fallbacks for optional GameVal name groups. */
export function patchOptionalOpenRs2GameValGroups(source) {
  if (typeof source !== 'string') throw new TypeError('Decoder source must be text.');
  let patched = source;
  for (const patch of PATCHES) {
    const count = patched.split(patch.before).length - 1;
    if (count !== 1) {
      throw new Error('Expected exactly one unpatched decoder expression for ' + patch.label + '; found ' + count + '.');
    }
    patched = patched.replace(patch.before, patch.after);
  }
  return patched;
}
