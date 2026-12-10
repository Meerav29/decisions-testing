// Runs scripts/corpus.json through Jev under several configurations. Resumable (JSONL per config).
// Usage: npx tsx scripts/eval-matrix.ts <env path> [--configs a,b] [--limit N] [--conc N]
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { TypeSafeJev } from '../src/server/jev/client';
import type { Email, Folder } from '../src/shared/types';

const args = process.argv.slice(2); const flag = (n: string, d?: string) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const envPath = args[0]; const env: Record<string, string> = {};
for (const l of readFileSync(envPath, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
const key = env.TYPESAFE_API_KEY; if (!key) throw new Error('no TYPESAFE_API_KEY');
const jev = new TypeSafeJev(key, env.JEV_MODEL || 'jev-1.14.0');

const f = (name: string, description?: string): Folder => ({ name, enabled: true, ...(description ? { description } : {}) });
const BASE = [f('Finance'), f('Receipts'), f('Travel'), f('Family')];
const MANY = [f('Finance', 'Statements, bills, tax documents, bank and card mail'), f('Receipts', 'Proof of purchase for things you bought'), f('Orders', 'Shipping and delivery updates for open orders'),
  f('Purchases', 'Order confirmations and invoices for past purchases'), f('Subscriptions', 'Recurring plans, renewals and trials'), f('Travel', 'Flights, hotels, rentals and trip plans'),
  f('Family', 'Kids, school, relatives and household logistics'), f('Work', 'Anything from colleagues, clients or your employer'), f('Health', 'Doctor, dental, pharmacy and insurance mail'), f('Newsletters worth reading', 'Editorial mailings you actually read')];
const headTail = (b: string) => (b.length <= 1900 ? b : b.slice(0, 950) + '\n[...]\n' + b.slice(-940));
const CONFIGS: Record<string, { folders: Folder[]; body: (b: string) => string }> = {
  base: { folders: BASE, body: b => b },
  nofolders: { folders: [], body: b => b },
  manyfolders: { folders: MANY, body: b => b },
  headtail: { folders: BASE, body: headTail },
  base2: { folders: BASE, body: b => b },
  fixed: { folders: BASE, body: b => b }, // same as base, but with the updated questions.ts (head+tail body, assistant lines dropped)
};

const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8'));
const items: any[] = corpus.items.slice(0, Number(flag('limit', '100000')));
const conc = Number(flag('conc', '6'));
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
for (const cfg of (flag('configs', Object.keys(CONFIGS).join(',')) as string).split(',')) {
  const file = new URL(`./results/matrix-${cfg}.jsonl`, import.meta.url);
  const done = new Set<string>(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).id) : []);
  const todo = items.filter(i => !done.has(i.id)); const t0 = Date.now(); let n = 0, bad = 0, next = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (next < todo.length) {
    const it = todo[next++]; const c = CONFIGS[cfg]; const t1 = Date.now();
    const email: Email = { threadId: it.id, latestMessageId: it.id, ...it.email, labels: ['INBOX', 'UNREAD'], body: c.body(it.email.body), unread: true };
    try { const a = await jev.ask(email, c.folders); appendFileSync(file, JSON.stringify({ id: it.id, cfg, ms: Date.now() - t1, a }) + '\n'); }
    catch (e: any) { bad++; appendFileSync(file, JSON.stringify({ id: it.id, cfg, ms: Date.now() - t1, error: String(e?.message ?? e).slice(0, 200) }) + '\n'); }
    n++; if (n % 25 === 0) console.log(cfg, n + '/' + todo.length, Math.round((Date.now() - t0) / 1000) + 's', 'errors', bad);
  } }));
  console.log(cfg, 'done', n, 'calls in', Math.round((Date.now() - t0) / 1000) + 's', 'errors', bad);
}
