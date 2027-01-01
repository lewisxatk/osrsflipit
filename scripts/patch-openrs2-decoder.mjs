import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { patchOptionalOpenRs2GameValGroups } from '../src/openrs2-decoder-patch.js';

const serverDir = resolve(process.env.OPENRS2_SERVER_DIR ?? '');
if (!process.env.OPENRS2_SERVER_DIR) throw new Error('OPENRS2_SERVER_DIR is required.');
const decoderPath = resolve(serverDir, 'src/decode.ts');
const source = await readFile(decoderPath, 'utf8');
const patched = patchOptionalOpenRs2GameValGroups(source);
await writeFile(decoderPath, patched, 'utf8');
console.log('Applied six version-checked optional GameVal fallbacks to the pinned upstream decoder.');
