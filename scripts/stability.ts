// Consistency run: the same emails sent many times, plus tiny edits that should not change the decision.
// Usage: npx tsx scripts/stability.ts <env path> [--conc N]
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { TypeSafeJev } from '../src/server/jev/client';
import type { Email, Folder } from '../src/shared/types';

const args = process.argv.slice(2); const ci = args.indexOf('--conc'); const conc = ci >= 0 ? Number(args[ci + 1]) : 6;
const env: Record<string, string> = {};
for (const l of readFileSync(args[0], 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
const jev = new TypeSafeJev(env.TYPESAFE_API_KEY, env.JEV_MODEL || 'jev-1.14.0');
const folders: Folder[] = ['Finance', 'Receipts', 'Travel', 'Family'].map(name => ({ name, enabled: true }));
const VARIANTS: Record<string, { reps: number; edit: (e: any) => any }> = {
  same: { reps: 10, edit: e => e },
  newlines: { reps: 3, edit: e => ({ ...e, body: e.body + '\n\n' }) },
  thanks: { reps: 3, edit: e => ({ ...e, body: e.body + '\nThanks!' }) },
  lowersubj: { reps: 3, edit: e => ({ ...e, subject: String(e.subject).toLowerCase() }) },
};
const items: any[] = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8')).items;
for (const [name, v] of Object.entries(VARIANTS)) {
  const file = new URL(`./results/stab-${name}.jsonl`, import.meta.url);
  const done = new Set<string>(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { const r = JSON.parse(l); return r.id + '#' + r.rep; }) : []);
  const todo = items.flatMap(it => Array.from({ length: v.reps }, (_, rep) => ({ it, rep }))).filter(t => !done.has(t.it.id + '#' + t.rep));
  let next = 0, bad = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (next < todo.length) {
    const { it, rep } = todo[next++]; const e = v.edit(it.email);
    const email: Email = { threadId: it.id, latestMessageId: it.id, ...e, labels: ['INBOX', 'UNREAD'], unread: true };
    try { appendFileSync(file, JSON.stringify({ id: it.id, rep, a: await jev.ask(email, folders) }) + '\n'); }
    catch (err: any) { bad++; appendFileSync(file, JSON.stringify({ id: it.id, rep, error: String(err?.message ?? err).slice(0, 200) }) + '\n'); }
  } }));
  console.log(name, 'done', todo.length, 'calls', Math.round((Date.now() - t0) / 1000) + 's', 'errors', bad);
}
