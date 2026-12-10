/**
 * Checks mobile Lighthouse scores on a few representative pages. Usage: pnpm exec tsx scripts/ci-lighthouse.ts <url>...
 *
 * On CI machines the first Chrome launch is often slow (the same page has scored 78, then 100).
 * Each page therefore gets one discarded warm-up run, then MEASURED_RUNS runs whose median is kept, like Lighthouse CI.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { belowThreshold, medianScores, MIN_SCORE, type Scores } from './lib/lighthouse';
import { log } from './lib/log';

const MEASURED_RUNS = 3;

function measure(url: string): Scores {
  execFileSync('pnpm', ['dlx', 'lighthouse@12', url, '--quiet', '--chrome-flags=--headless=new --no-sandbox',
    '--only-categories=performance,accessibility,best-practices,seo', '--output=json', '--output-path=lh.json'], { stdio: 'inherit' });
  const report = JSON.parse(readFileSync('lh.json', 'utf8')) as { categories: Record<string, { score: number }> };
  return Object.fromEntries(Object.entries(report.categories).map(([k, v]) => [k, Math.round(v.score * 100)]));
}

let failed = false;
for (const url of process.argv.slice(2)) {
  log.info({ url, warmup: measure(url) }, 'Warm-up run discarded');
  const runs = Array.from({ length: MEASURED_RUNS }, (_, i) => {
    const scores = measure(url);
    log.info({ url, run: i + 1, scores }, 'Lighthouse scores');
    return scores;
  });
  const median = medianScores(runs);
  log.info({ url, median }, 'Lighthouse median');
  for (const [category, score] of belowThreshold(median)) {
    log.error({ url, category, score, min: MIN_SCORE }, 'Lighthouse score below threshold');
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
