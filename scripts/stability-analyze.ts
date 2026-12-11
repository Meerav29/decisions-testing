// Consistency and calibration from scripts/stability.ts output. Writes scripts/results/stability.json
import { readFileSync, writeFileSync } from 'node:fs';
import { decide } from '../src/server/policy/decide';
import { hasUpcomingDate } from '../src/server/policy/futureDate';
import { ageDays } from '../src/server/jev/questions';
import { DEFAULT_SETTINGS, NOUL_IDS } from '../src/shared/types';

const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8'));
const NOW = new Date(corpus.now); const byId: Record<string, any> = Object.fromEntries(corpus.items.map((i: any) => [i.id, i]));
const T = DEFAULT_SETTINGS.thresholds;
const load = (v: string) => readFileSync(new URL(`./results/stab-${v}.jsonl`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => !r.error);
const label = (o: any) => o.kind === 'auto_archive' ? 'archive' : o.kind === 'queue' ? 'ask' : o.dest === 'archive' ? 'archive' : o.dest === 'keep' ? 'keep' : 'file:' + o.dest.slice(6);
const pick = (c: string) => c === 'archive' ? 'archive' : c === 'keep' ? 'keep' : 'file:' + c.slice(6);
const outcome = (r: any) => label(decide(r.a, ageDays(byId[r.id].email.date, NOW), T, !!process.env.GUARD && hasUpcomingDate(byId[r.id].email.body, byId[r.id].email.date, NOW)));
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const group = (rs: any[]) => { const g: Record<string, any[]> = {}; rs.forEach(r => (g[r.id] ??= []).push(r)); return g; };

const same = load('same'); const g = group(same); const out: any = {};
// 1. Repeat consistency
let allSame = 0, pickSame = 0; const flippers: any[] = []; const pairDiff: number[] = []; const noulSd: Record<string, number[]> = {}; const noulRange: Record<string, number> = {};
for (const [id, rs] of Object.entries(g)) {
  const outs = rs.map(outcome); const picks = rs.map(r => pick(r.a.destination.choice));
  const modal = Object.entries(outs.reduce((c: any, o) => (c[o] = (c[o] ?? 0) + 1, c), {})).sort((a: any, b: any) => b[1] - a[1]); 
  if (new Set(outs).size === 1) allSame++; else flippers.push({ id, archetype: byId[id].archetype, outcomes: Object.fromEntries(modal) });
  if (new Set(picks).size === 1) pickSame++;
  let d = 0, n = 0; for (let i = 0; i < outs.length; i++) for (let j = i + 1; j < outs.length; j++) { n++; if (outs[i] !== outs[j]) d++; } pairDiff.push(d / n);
  for (const k of NOUL_IDS) { const v = rs.map(r => r.a.nouls[k]); (noulSd[k] ??= []).push(sd(v)); noulRange[k] = Math.max(noulRange[k] ?? 0, Math.max(...v) - Math.min(...v)); }
}
const N = Object.keys(g).length;
out.repeat = { emails: N, repsPerEmail: 10, finalOutcomeIdenticalAll10: r3(allSame / N), pickIdenticalAll10: r3(pickSame / N), meanPairwiseDisagreement: r3(mean(pairDiff)),
  noul: Object.fromEntries(NOUL_IDS.map(k => [k, { meanSd: r3(mean(noulSd[k])), maxRange: r3(noulRange[k]) }])), flippers: flippers.length, flipperSample: flippers.slice(0, 25) };
const flipArch: Record<string, number> = {}; flippers.forEach(f => flipArch[f.archetype] = (flipArch[f.archetype] ?? 0) + 1); out.repeat.flippersByArchetype = flipArch;

// 2. Tiny edits: does the final outcome differ from the 'same' modal outcome beyond the repeat noise?
const modalOf = (id: string) => { const o = g[id].map(outcome); const c: any = {}; o.forEach(x => c[x] = (c[x] ?? 0) + 1); return Object.entries(c).sort((a: any, b: any) => b[1] - a[1])[0][0] as string; };
const stable = Object.keys(g).filter(id => new Set(g[id].map(outcome)).size === 1);
out.edits = {};
for (const v of ['newlines', 'thanks', 'lowersubj']) {
  const rs = load(v); let diff = 0, diffStable = 0, nStable = 0; const sdNoul: number[] = []; const ex: any[] = [];
  for (const r of rs) { const o = outcome(r); const m = modalOf(r.id); const d = o !== m; if (d) diff++; if (stable.includes(r.id)) { nStable++; if (d) { diffStable++; if (ex.length < 12) ex.push({ id: r.id, from: m, to: o }); } } }
  out.edits[v] = { calls: rs.length, outcomeChanged: r3(diff / rs.length), onStableEmails: { calls: nStable, changed: diffStable, rate: r3(diffStable / nStable) }, examples: ex,
    meanAbsNoulShift: r3(mean(rs.flatMap(r => NOUL_IDS.map(k => Math.abs(r.a.nouls[k] - mean(g[r.id].map((x: any) => x.a.nouls[k]))))))) };
}
out.edits.baselineRepeatDisagreement = out.repeat.meanPairwiseDisagreement;

// 3. Calibration. Truth: archive acceptable? keep required? Bins of 0.1 over every one of the 4200 calls.
const bins = (pairs: [number, boolean][]) => { const b = Array.from({ length: 10 }, () => ({ n: 0, hit: 0, p: 0 })); for (const [p, y] of pairs) { const i = Math.min(9, Math.floor(p * 10)); b[i].n++; b[i].hit += y ? 1 : 0; b[i].p += p; }
  const rows = b.map((x, i) => ({ bin: `${i / 10}-${(i + 1) / 10}`, n: x.n, meanP: x.n ? r3(x.p / x.n) : null, actual: x.n ? r3(x.hit / x.n) : null }));
  const ece = b.reduce((s, x) => s + (x.n ? Math.abs(x.hit / x.n - x.p / x.n) * x.n : 0), 0) / pairs.length; return { rows, ece: r3(ece) }; };
const archOk = (id: string) => byId[id].ok.includes('archive');
const keepOk = (id: string) => byId[id].ok.includes('keep');
const pickOk = (r: any) => byId[r.id].ok.includes(pick(r.a.destination.choice));
out.calibration = {
  'P(archive) vs archive acceptable': bins(same.map(r => [r.a.destination.probabilities.archive ?? 0, archOk(r.id)])),
  'P(keep) vs keep acceptable': bins(same.map(r => [r.a.destination.probabilities.keep ?? 0, keepOk(r.id)])),
  'pick confidence vs pick acceptable': bins(same.map(r => [r.a.destination.confidence, pickOk(r)])),
  'bulk_marketing vs archive acceptable': bins(same.map(r => [r.a.nouls.bulk_marketing, archOk(r.id)])),
};
// Archive gate: of calls where the policy auto-archived, how many were actually safe, by confidence bin
const auto = same.filter(r => outcome(r) === 'archive').map(r => ({ c: r.a.destination.confidence, ok: archOk(r.id) }));
out.autoArchive = { n: auto.length, safe: r3(auto.filter(a => a.ok).length / auto.length), byConfidence: ['0.85-0.90', '0.90-0.95', '0.95-1.00'].map((l, i) => { const lo = [0.85, 0.9, 0.95][i], hi = [0.9, 0.95, 1.01][i]; const s = auto.filter(a => a.c >= lo && a.c < hi); return { bin: l, n: s.length, safe: s.length ? r3(s.filter(a => a.ok).length / s.length) : null }; }) };
// Confident but wrong
out.confidentWrong = { pickConfidenceAtLeast90AndWrong: same.filter(r => r.a.destination.confidence >= 0.9 && !pickOk(r)).length, ofConfidentCalls: same.filter(r => r.a.destination.confidence >= 0.9).length,
  archiveProbAtLeast90ButArchiveUnsafe: same.filter(r => (r.a.destination.probabilities.archive ?? 0) >= 0.9 && !archOk(r.id)).length, ofArchiveAtLeast90: same.filter(r => (r.a.destination.probabilities.archive ?? 0) >= 0.9).length };
writeFileSync(new URL('./results/stability.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ repeat: { ...out.repeat, flipperSample: undefined, noul: undefined }, noulSd: Object.fromEntries(Object.entries(out.repeat.noul).map(([k, v]: any) => [k, `${v.meanSd}/${v.maxRange}`])), edits: Object.fromEntries(Object.entries(out.edits).map(([k, v]: any) => [k, typeof v === 'number' ? v : { changed: v.outcomeChanged, stableRate: v.onStableEmails.rate, noulShift: v.meanAbsNoulShift }])), autoArchive: out.autoArchive, confidentWrong: out.confidentWrong, ece: Object.fromEntries(Object.entries(out.calibration).map(([k, v]: any) => [k, v.ece])) }, null, 1));
