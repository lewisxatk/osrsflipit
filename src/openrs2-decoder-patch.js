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
    label: 'skip unrelated tables, sprites and map decoding',
    before: '  const decoded = buildEntities(items, await NPC.all(cache), await Obj.all(cache), names);',
    after: '  const decoded = buildEntities(items, await NPC.all(cache), await Obj.all(cache), names);\n  return { ...decoded, tables: EMPTY_TABLES };',
  },
];

/**
 * Apply narrow, version-checked compatibility changes to the pinned upstream
 * decoder. This pipeline needs item/NPC entities and their relationships,
 * not the unrelated sprite, DB-table, guide or map datasets.
 */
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
