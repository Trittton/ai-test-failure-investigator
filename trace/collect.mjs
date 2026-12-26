import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateBundle } from '../core/investigate.mjs';
import { extract } from './extract.mjs';

const dir = process.argv[2];
if (!dir) throw Error('Usage: node trace/collect.mjs <lab output directory>');
const bundle = JSON.parse(await readFile(join(dir,'evidence.json'),'utf8'));
validateBundle(bundle);
const traces = {};
for (const {id} of bundle.items) {
  if (!/^[a-f0-9]{10}$/.test(id)) throw Error('Expected a lab id');
  try {
    traces[id] = await extract(join(dir,'traces',id+'.zip'));
  } catch (e) {
    throw Error(id + ' ' + e.message);
  }
}
await writeFile(join(dir,'signals.json'), JSON.stringify(traces,null,1)+'\n');
console.log(bundle.items.length, 'traces indexed');
