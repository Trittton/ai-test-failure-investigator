import { writeFileSync } from 'node:fs';
import { replay, serialize } from './records.mjs';

const runs = replay();
writeFileSync(new URL('../docs/results.js', import.meta.url), serialize(runs));
for (const [split, { models }] of Object.entries(runs)) {
  console.table(models.map(m => ({
    split, name: m.name, classified: m.score.correct + '/' + m.score.total,
    pairF1: m.score.pairF1.toFixed(3), elapsedMs: m.ms
  })));
}
