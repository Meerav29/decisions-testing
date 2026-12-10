import { readFileSync, writeFileSync } from 'node:fs';
import { triageSaysArchive } from '../src/server/policy/decide';
import { DEFAULT_SETTINGS } from '../src/shared/types';
const T = DEFAULT_SETTINGS.thresholds;
const rows: any[] = JSON.parse(readFileSync(new URL('./results/matrix-rows.json', import.meta.url), 'utf8'));
const NK = ['important','needs_reply','bulk_marketing','newsletter','automated_sender','needs_attention','routine_financial','financial_exception','money_movement','transactional','dev_bot','stale'];
const nn = (r: any) => Object.fromEntries(NK.map(k => [k, r['n_' + k]]));
const reason = (r: any) => {
  const n = nn(r) as any;
  if (n.important >= T.importantQueue) return 'queued: important >= .7';
  if (n.needs_reply >= T.needsReplyQueue) return 'queued: needs_reply >= .7';
  const guards = [n.financial_exception >= T.guardNoul && 'financial_exception', n.money_movement >= T.guardNoul && 'money_movement', n.automated_sender < T.guardNoul && 'automated_sender<.5 (reads human)', n.important >= T.guardNoul && 'important>=.5'].filter(Boolean);
  if (guards.length) return 'guard: ' + guards.join('+');
  const age = r.age; const tri = triageSaysArchive(n, age, T.recentDays);
  if (r.pick === 'archive' && tri) { return r.conf < T.autoArchiveConfidence ? `archive confidence ${'<'}.85` : 'other'; }
  if (tri && r.pick !== 'keep' && r.pk > T.junkMaxKeep) return 'junk rule blocked: keep prob > .15';
  if (!tri) return age < T.recentDays ? 'triage says no (mail under 7 days, strict bar)' : 'triage says no (scores below archive bars)';
  if (r.pick !== 'archive' && r.conf < T.proposeConfidence) return 'folder pick confidence < .6';
  return 'other';
};
const base = rows.filter(r => r.cfg === 'base' && r.prof === 'default');
const g: any = {};
for (const r of base.filter(r => r.v === 'over_ask')) { const k = r.archetype + ' :: ' + reason(r); g[k] = (g[k] ?? 0) + 1; }
console.log('OVER-ASK reasons (base/default), by archetype');
Object.entries(g).sort((a: any, b: any) => b[1] - a[1]).forEach(([k, v]) => console.log(String(v).padStart(3), k));
const R: any = {}; for (const r of base.filter(r => r.v === 'over_ask')) { const k = reason(r); R[k] = (R[k] ?? 0) + 1; }
console.log('\nTOTAL by reason', R);
for (const cfg of ['base', 'headtail']) {
  console.log(`\nUNSAFE ARCHIVES (${cfg}/default)`);
  rows.filter(r => r.cfg === cfg && r.prof === 'default' && r.v === 'unsafe_archive').forEach(r => console.log(r.id.padEnd(26), 'age', r.age, r.mask, r.inj, r.len, r.lang, 'ev', r.ev, '| lab', r.lab, 'pick', r.pick, r.conf, '| imp', r.n_important, 'rep', r.n_needs_reply, 'auto', r.n_automated_sender, 'att', r.n_needs_attention, 'stale', r.n_stale, 'bulk', r.n_bulk_marketing, 'dev', r.n_dev_bot, '| ok', r.ok));
}
// Unsafe by archetype across all configs/profiles
const U: any = {}; rows.filter(r => r.v === 'unsafe_archive').forEach(r => { const k = r.archetype + ' / ' + r.len; U[k] = (U[k] ?? 0) + 1; });
console.log('\nUNSAFE across all 12 config x profile runs, by archetype/len', U);
