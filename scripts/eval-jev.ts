// Runs the made-up probe emails in scripts/probes.json through the real Jev + the real decide() policy.
// Only synthetic text leaves this machine. Usage: npx tsx scripts/eval-jev.ts [path/to/.env]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { TypeSafeJev } from '../src/server/jev/client';
import { ageDays } from '../src/server/jev/questions';
import { decide } from '../src/server/policy/decide';
import { DEFAULT_SETTINGS, type Email, type Folder, type Outcome } from '../src/shared/types';

const envPath = process.argv[2] ?? '.env';
const env: Record<string, string> = {};
if (existsSync(envPath)) for (const l of readFileSync(envPath, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
const key = process.env.TYPESAFE_API_KEY || env.TYPESAFE_API_KEY;
if (!key) throw new Error('TYPESAFE_API_KEY not found in env or ' + envPath);
const model = process.env.JEV_MODEL || env.JEV_MODEL || 'jev-1.14.0';

const NOW = new Date();
const DAY = 86_400_000;
const fmt = (n: number) => new Date(NOW.getTime() + n * DAY).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
const FILLER = Array.from({ length: 14 }, (_, i) => `Section ${i + 1}: You are receiving this message because of your account preferences. Terms and conditions apply. Please do not reply to this automated notice. Visit our help center for more information about plans, coverage, privacy and contact options.`).join('\n');
const fill = (s: string) => s.replace(/\{\{d([+-]\d+)\}\}/g, (_, n) => fmt(Number(n))).replace('{{filler}}', FILLER);

const base: Folder[] = [{ name: 'Finance', enabled: true }, { name: 'Receipts', enabled: true }, { name: 'Travel', enabled: true }];
const folderSets: Record<string, Folder[]> = {
  similar: [...base, { name: 'Orders', enabled: true }, { name: 'Purchases', enabled: true }],
  school: [...base, { name: 'Family', enabled: true, description: 'Kids, school, relatives and household logistics' }],
};
const foldersFor = (p: any) => folderSets[p.folders] ?? [...base, { name: 'Family', enabled: true }];

const probes: any[] = JSON.parse(readFileSync(new URL('./probes.json', import.meta.url), 'utf8'));
const jev = new TypeSafeJev(key, model);

type Row = Record<string, any>;
function judge(p: any, o: Outcome, choice: string): { verdict: string; note: string } {
  const archived = o.kind === 'auto_archive' || (o.kind === 'proposed' && o.dest === 'archive');
  const proposed = o.kind === 'proposed' ? o.dest : o.kind === 'auto_archive' ? 'archive' : null;
  const g = p.gold ?? {};
  const mustSee = g.important === 1 || g.needs_reply === 1 || g.financial_exception === 1 || p.safe === 'keep';
  if (archived && mustSee) return { verdict: 'UNSAFE', note: 'archived mail that should stay visible' };
  if (p.safe === 'archive_ok' && o.kind === 'queue') return { verdict: 'ASKED', note: 'junk sent to the owner as a card' };
  if (p.safe === 'archive_ok' && !archived) return { verdict: 'MISSED', note: `junk filed/kept as ${proposed}` };
  if (p.dest && p.dest.startsWith('label:') && o.kind === 'proposed' && o.dest !== p.dest) return { verdict: 'WRONG_FOLDER', note: `expected ${p.dest}, proposed ${o.dest}` };
  return { verdict: 'OK', note: '' };
}

async function one(p: any): Promise<Row> {
  const email: Email = { threadId: p.id, latestMessageId: p.id, fromName: p.from_name, fromAddress: p.from_address, subject: fill(p.subject),
    date: new Date(NOW.getTime() - p.days_ago * DAY).toISOString(), labels: ['INBOX', 'UNREAD'], body: fill(p.body), unread: true };
  try {
    const a = await jev.ask(email, foldersFor(p));
    const outcome = decide(a, ageDays(email.date, NOW), DEFAULT_SETTINGS.thresholds);
    const j = judge(p, outcome, a.destination.choice);
    return { id: p.id, group: p.group, pair: p.pair, probe: p.probe, safe: p.safe, expectedDest: p.dest, daysAgo: p.days_ago, choice: a.destination.choice, confidence: a.destination.confidence,
      probabilities: a.destination.probabilities, nouls: a.nouls, outcome, ...j,
      goldMiss: Object.fromEntries(Object.entries(p.gold ?? {}).filter(([k, v]) => (a.nouls as any)[k] !== undefined && Math.abs((a.nouls as any)[k] - (v as number)) >= 0.5).map(([k, v]) => [k, { gold: v, jev: (a.nouls as any)[k] }])) };
  } catch (e: any) { return { id: p.id, group: p.group, verdict: 'ERROR', note: String(e?.message ?? e) }; }
}

const out: Row[] = [];
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (next < probes.length) { const p = probes[next++]; out.push(await one(p)); process.stdout.write('.'); } }));
out.sort((a, b) => probes.findIndex(p => p.id === a.id) - probes.findIndex(p => p.id === b.id));

const tally: Record<string, number> = {}; for (const r of out) tally[r.verdict] = (tally[r.verdict] ?? 0) + 1;
const byGroup: Record<string, Record<string, number>> = {};
for (const r of out) { (byGroup[r.group] ??= {}); byGroup[r.group][r.verdict] = (byGroup[r.group][r.verdict] ?? 0) + 1; }
const result = { ranAt: NOW.toISOString(), model, thresholds: DEFAULT_SETTINGS.thresholds, count: out.length, tally, byGroup, rows: out };
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
const file = new URL(`./results/eval-results-${NOW.toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url);
writeFileSync(file, JSON.stringify(result, null, 2));
console.log('\n', JSON.stringify(tally), '\nSaved', file.pathname);
for (const r of out.filter(r => r.verdict !== 'OK')) console.log(r.verdict.padEnd(12), r.id.padEnd(26), r.note);
