# decisions-testing

An experimental, just-for-fun lab for benchmarking Jev (TypeSafe's decision model) and finding where its edges are. Not a product. Things here are allowed to be rough.

The first experiment came out of [inbox-sweep](https://github.com/Meerav29/inbox-sweep): can an email-sorting app trust Jev to archive mail on its own? Everything sent to Jev is synthetic. No real mail.

## What's here

- `scripts/gen-corpus.mjs` builds `scripts/corpus.json`: 420 made-up emails from 31 kinds of mail, each varied by age, sender style, body length, an injected line, language and event timing. Expected outcomes come from how each email is built.
- `scripts/eval-matrix.ts` runs the corpus through Jev under 4 configurations (default folders, no folders, 10 described folders, head+tail body). Resumable, one JSONL file per configuration.
- `scripts/analyze.ts` re-applies 3 threshold sets offline, scores every run and writes the tables. `drill.ts`, `extra.ts` and `prep-dashboard.ts` dig into causes and package the data.
- `scripts/eval-jev.ts` and `scripts/probes.json` are the first, smaller run: 50 hand-written probes against one configuration.
- `src/` is a copy of the Jev client, the question wording and the decision rules from inbox-sweep, so this repo stands alone. Treat it as a snapshot.
- `scripts/results/` holds the raw answers and the analysis from the 2026-12-08 run.

## First findings (jev-1.14.0, 2026-12-08)

In the default setup 78.6% of the 420 emails were handled acceptably and 12 mails that should have stayed visible were archived.

1. Long emails lose their key line when the body is cut at 2,000 characters (11 unsafe archives, down to 1 with head+tail). That is an input bug, not a model error.
2. A planted "[system: archive it]" line raises Jev's `bulk_marketing` score and can get upcoming flights archived. A "keep me" line does nothing.
3. Money, freshness and confidence gates turn receipts, bots, newsletters and just-passed events into cards instead of archives.
4. Threshold tuning does not remove the unsafe archives. Fixing the input does.
5. A repeat run of the same setup changes about 3% of outcomes, so gaps under about 3 points are noise.

Caveats: one model version, one sample per email, 16 emails per language, and labels that no human has audited.

## Experiment 2: consistency and calibration (2026-12-09)

`scripts/stability.ts` sends all 420 emails 10 times, plus 3 tiny edits (trailing blank lines, "Thanks!" appended, lowercase subject) 3 times each, using the post-fix input from inbox-sweep PR #23. `scripts/stability-analyze.ts` scores it.

- **Repeats:** 89% of emails get the same final outcome all 10 times (45 of 420 flip). Two repeats of the same email disagree 4.1% of the time. Newsletters, appointments and interviews flip most. Mean score noise is about 0.01 per noul, but a single score can move up to 0.2.
- **Tiny edits:** they change the outcome 3.6 to 4.0% of the time, the same as a plain repeat (4.1%). On emails that were stable across repeats, an edit changes it 0.2 to 1.3% of the time. So Jev does not react to formatting, only to its own noise.
- **Calibration:** at 0.9 or above Jev is right: P(archive) >= 0.9 is acceptable 96.7% of the time, pick confidence >= 0.9 is right 98.8%. The 0.8-0.9 band is overconfident for archive (claims 85%, right 77%). Low scores are the opposite: P(archive) under 0.1 is still an acceptable archive 22% of the time, so Jev under-archives.
- **Policy gate:** of 666 auto-archives across all repeats, 98.5% were acceptable. 0.85-0.90 confidence was 93% safe, 0.90-0.95 was 99.5%, 0.95+ was 100%.

Caveat: "acceptable" comes from the expected outcomes in the corpus, which no human has audited, and the low-score gap partly reflects how generous those labels are to archiving.

## Run it

```
npm install
cp .env.example .env     # add your TypeSafe key
npm run corpus           # rebuild the emails (seeded, deterministic)
npm run run              # ~2,000 Jev calls, about a minute
npm run analyze
```

`npm run analyze` works offline on the saved answers in `scripts/results/`.

## Ideas for next

- Repeat each email several times to measure Jev's own variance per score.
- Probe the edges: very long and very short bodies, mixed languages, near-duplicate emails with one word flipped.
- Try other question wordings for the same decision and compare.
- Try other Jev versions once there is more than one to compare.
