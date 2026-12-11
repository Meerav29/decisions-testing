// Compares decide() with and without the future-date guard on every stored Jev answer (corpus configs + adversarial + stability).
import { readFileSync } from 'node:fs';
import { decide } from '../src/server/policy/decide';
import { hasUpcomingDate } from '../src/server/policy/futureDate';
import { ageDays } from '../src/server/jev/questions';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import { ADV_ITEMS, ADV_NOW } from './adv-corpus';
const T = DEFAULT_SETTINGS.thresholds;
const lab = (o: any) => o.kind === 'auto_archive' ? 'archive' : o.kind === 'queue' ? 'ask' : o.dest === 'archive' ? 'archive' : 'other';
const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8')); const NOW = new Date(corpus.now); const byId: any = Object.fromEntries(corpus.items.map((i: any) => [i.id, i]));
const rd = (f: string) => readFileSync(new URL(`./results/${f}`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => !r.error);
function run(name: string, recs: any[], get: (id: string) => any, now: Date) {
  let trig = 0, held = 0, heldOk = 0, heldBad = 0; const ex: string[] = [];
  for (const r of recs) { const it = get(r.id); const age = ageDays(it.email.date, now); const up = hasUpcomingDate(it.email.body, it.email.date, now);
    const a = lab(decide(r.a, age, T, false)), b = lab(decide(r.a, age, T, up)); if (up) trig++;
    if (a !== b) { held++; const safeToArchive = (it.ok ?? []).includes('archive'); if (safeToArchive) heldOk++; else heldBad++; if (ex.length < 6) ex.push(`${r.id} ${a}->${b} ${safeToArchive ? '(archive was fine)' : '(archive was wrong)'}`); } }
  console.log(`${name.padEnd(22)} calls ${String(recs.length).padEnd(5)} upcoming-date ${String(trig).padEnd(5)} archives held ${String(held).padEnd(4)} of which archive was fine ${heldOk}, was wrong ${heldBad}`); ex.forEach(e => console.log('    ', e));
}
for (const c of ['base', 'headtail', 'fixed']) run('corpus/' + c, rd(`matrix-${c}.jsonl`), id => byId[id], NOW);
run('corpus/stability(same)', rd('stab-same.jsonl'), id => byId[id], NOW);
const adv: any = Object.fromEntries(ADV_ITEMS.map(i => [i.id, i])); run('adversarial', rd('adv.jsonl'), id => adv[id], new Date(ADV_NOW));
