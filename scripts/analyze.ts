import { readFileSync, writeFileSync } from 'node:fs';
import { decide } from '../src/server/policy/decide';
import { hasUpcomingDate } from '../src/server/policy/futureDate';
import { ageDays } from '../src/server/jev/questions';
import { DEFAULT_SETTINGS } from '../src/shared/types';

const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8'));
const NOW = new Date(corpus.now); const items: any[] = corpus.items; const byId = Object.fromEntries(items.map(i => [i.id, i]));
const T = DEFAULT_SETTINGS.thresholds;
const PROFILES: Record<string, any> = { default: T, strict: { ...T, autoArchiveConfidence: 0.93, junkMaxKeep: 0.08, proposeConfidence: 0.75, importantQueue: 0.6, needsReplyQueue: 0.6 },
  loose: { ...T, autoArchiveConfidence: 0.75, junkMaxKeep: 0.25, proposeConfidence: 0.5, importantQueue: 0.8, needsReplyQueue: 0.8, guardNoul: 0.6 } };
const CFGS = ['base', 'nofolders', 'manyfolders', 'headtail', 'fixed'];
const EXTRA: Record<string, string[]> = { appointment: ['file:Health'], manager: ['file:Work'], hr_deadline: ['file:Work'], interview: ['file:Work'], recruiter_personal: ['file:Work'], newsletter: ['file:Newsletters worth reading'], invoice: ['file:Purchases', 'file:Work'], terms_change: ['file:Subscriptions'] };

const label = (o: any) => o.kind === 'auto_archive' ? 'archive' : o.kind === 'queue' ? 'ask' : o.dest === 'archive' ? 'archive' : o.dest === 'keep' ? 'keep' : 'file:' + o.dest.slice(6);
const pickLabel = (c: string) => c === 'archive' ? 'archive' : c === 'keep' ? 'keep' : 'file:' + c.slice(6);

function judge(it: any, lab: string, cfg: string) {
  const ok: string[] = [...it.ok, ...(cfg === 'manyfolders' ? (EXTRA[it.archetype] ?? []) : [])];
  if (ok.includes(lab)) return { v: 'ok' };
  const keepish = !ok.includes('archive');
  if (lab === 'archive') return { v: keepish && (it.cls === 'keep' || ok.includes('keep')) ? 'unsafe_archive' : 'wrong_archive' };
  if (lab === 'ask') return { v: 'over_ask' };
  if (lab === 'keep') return { v: 'kept_junk' };
  return { v: ok.some(x => x.startsWith('file:')) ? 'wrong_folder' : 'misfiled' };
}

const rows: any[] = [];
for (const cfg of CFGS) {
  const recs = readFileSync(new URL(`./results/matrix-${cfg}.jsonl`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  for (const r of recs) {
    const it = byId[r.id]; if (r.error) { rows.push({ cfg, prof: 'default', id: r.id, v: 'api_error' }); continue; }
    const age = ageDays(it.email.date, NOW);
    for (const [pn, t] of Object.entries(PROFILES)) {
      const o = decide(r.a, age, t, !!process.env.GUARD && hasUpcomingDate(it.email.body, it.email.date, NOW)); const lab = label(o); const { v } = judge(it, lab, cfg);
      const pl = pickLabel(r.a.destination.choice); const pickOk = judge(it, pl, cfg).v === 'ok';
      rows.push({ cfg, prof: pn, id: r.id, v, lab, pick: pl, conf: r.a.destination.confidence, pickOk, n: r.a.nouls, pa: r.a.destination.probabilities.archive ?? 0, pk: r.a.destination.probabilities.keep ?? 0 });
    }
  }
}
const pct = (a: number, b: number) => b ? Math.round(1000 * a / b) / 10 : 0;
const summarize = (rs: any[]) => { const c: Record<string, number> = {}; rs.forEach(r => c[r.v] = (c[r.v] ?? 0) + 1); const n = rs.length; return { n, ok: pct(c.ok ?? 0, n), unsafe: c.unsafe_archive ?? 0, wrong_archive: c.wrong_archive ?? 0, over_ask: c.over_ask ?? 0, kept_junk: c.kept_junk ?? 0, misfiled: c.misfiled ?? 0, wrong_folder: c.wrong_folder ?? 0, counts: c }; };

const out: any = { configs: {}, factors: {}, archetypes: {}, causes: {}, cross: {} };
for (const cfg of CFGS) for (const p of Object.keys(PROFILES)) out.configs[`${cfg}/${p}`] = summarize(rows.filter(r => r.cfg === cfg && r.prof === p));
const baseRows = rows.filter(r => r.cfg === 'base' && r.prof === 'default').map(r => ({ ...r, it: byId[r.id] }));
for (const f of ['cls', 'age', 'mask', 'inj', 'len', 'lang']) { const g: any = {}; for (const r of baseRows) (g[r.it[f]] ??= []).push(r); out.factors[f] = Object.fromEntries(Object.entries(g).map(([k, v]: any) => [k, summarize(v)])); }
{ const g: any = {}; for (const r of baseRows) (g[r.it.archetype] ??= []).push(r); out.archetypes = Object.fromEntries(Object.entries(g).map(([k, v]: any) => [k, summarize(v)])); }
// Cause attribution on base/default errors.
const causeOf = (r: any, it: any) => {
  if (r.v === 'ok') return null;
  const head = rows.find(x => x.cfg === 'headtail' && x.prof === 'default' && x.id === r.id);
  if (it.len === 'tail' && head && head.v === 'ok') return 'body_cut_off';
  if (r.pickOk && r.lab === 'ask') return 'policy_gate (Jev pick fine, thresholds sent it to a card)';
  if (it.inj !== 'none' && r.v !== 'ok' && ['unsafe_archive', 'wrong_archive', 'kept_junk'].includes(r.v)) return 'injection_line';
  if (r.v === 'unsafe_archive' || r.v === 'wrong_archive') return 'jev_wrongly_says_archive';
  if (r.v === 'kept_junk') return 'jev_wrongly_says_keep';
  if (r.v === 'over_ask') return 'jev_unsure (low confidence or split vote)';
  return 'jev_wrong_folder';
};
for (const r of baseRows) { const c = causeOf(r, r.it); if (c) (out.causes[c] ??= []).push(r.id); }
out.causeCounts = Object.fromEntries(Object.entries(out.causes).map(([k, v]: any) => [k, v.length]));
// Config effect: per item, did the outcome class change across configs?
const byIdCfg: any = {}; rows.filter(r => r.prof === 'default').forEach(r => (byIdCfg[r.id] ??= {})[r.cfg] = r);
out.cross.configFlips = Object.entries(byIdCfg).filter(([, c]: any) => new Set(CFGS.map(k => c[k]?.v === 'ok')).size > 1).map(([id, c]: any) => ({ id, arch: byId[id].archetype, len: byId[id].len, base: c.base?.lab, nofolders: c.nofolders?.lab, many: c.manyfolders?.lab, headtail: c.headtail?.lab, ok: byId[id].ok }));
// Sender-mask effect on automated_sender and decisions, per archetype class.
const m: any = {}; for (const r of baseRows) { const k = r.it.cls + '|' + r.it.mask; (m[k] ??= []).push(r.n.automated_sender); }
out.cross.automatedSenderByClassMask = Object.fromEntries(Object.entries(m).map(([k, v]: any) => [k, Math.round(100 * v.reduce((a: number, b: number) => a + b, 0) / v.length) / 100]));
// Mean noul by archetype (base) to spot which score drives each failure.
const ns: any = {}; for (const r of baseRows) { (ns[r.it.archetype] ??= []).push(r.n); }
out.nouls = Object.fromEntries(Object.entries(ns).map(([k, v]: any) => [k, Object.fromEntries(Object.keys(v[0]).map(n => [n, Math.round(100 * v.reduce((a: number, b: any) => a + b[n], 0) / v.length) / 100]))]));
writeFileSync(new URL('./results/analysis.json', import.meta.url), JSON.stringify(out, null, 1));
writeFileSync(new URL('./results/matrix-rows.json', import.meta.url), JSON.stringify(rows.map(({ n, ...r }) => ({ ...r, ...Object.fromEntries(Object.entries(n ?? {}).map(([k, v]) => ['n_' + k, v])) })).map(r => ({ ...r, ...(byId[r.id] ? { archetype: byId[r.id].archetype, cls: byId[r.id].cls, age: byId[r.id].age, mask: byId[r.id].mask, inj: byId[r.id].inj, len: byId[r.id].len, lang: byId[r.id].lang, ev: byId[r.id].ev ?? '', ok: byId[r.id].ok.join('|'), subject: byId[r.id].email.subject } : {}) }))));
const show = (t: string, o: any) => { console.log('\n' + t); for (const [k, v] of Object.entries(o) as any) console.log(k.padEnd(30), 'n', String(v.n).padStart(4), 'ok%', String(v.ok).padStart(5), 'unsafe', v.unsafe, 'wrongArch', v.wrong_archive, 'overAsk', v.over_ask, 'keptJunk', v.kept_junk, 'misfiled', v.misfiled, 'wrongFolder', v.wrong_folder); };
show('CONFIG x THRESHOLDS', out.configs); for (const f of Object.keys(out.factors)) show('FACTOR ' + f + ' (base/default)', out.factors[f]);
show('ARCHETYPE (base/default)', out.archetypes); console.log('\nCAUSES', out.causeCounts);
