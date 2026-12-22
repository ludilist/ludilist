/**
 * Renders every page of the site ahead of time and stores the ones that changed (see docs/ARCHITECTURE.md,
 * "Pages stored ahead of time"):
 *   pnpm render:pages [--allow-deletions] [--commit <sha>]   into the bucket, then purges the site's cache
 *   pnpm render:pages --out <dir>                            into a local folder, to look at the pages
 *   pnpm render:pages --print-commit                         prints the commit the stored pages come from, if any
 * Needs a built site (`pnpm build`), which it runs locally with wrangler against DATABASE_URL. Reads the bucket's
 * PAGES_* variables without --out, and to render into it PURGE_TOKEN and SITE_URL (default https://ludilist.com).
 * `--commit` records the commit the pages are rendered from before any page is fetched.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { listPageAddresses } from './lib/page-addresses';
import { dirStore, s3Store } from './lib/page-store';
import { purgeSite } from './lib/purge';
import { redactCredentials } from './lib/redact';
import { readRenderCommand, wranglerEnv } from './lib/render-options';
import { runRender } from './lib/render-run';

const WRANGLER_CONFIG = 'dist/server/wrangler.json';
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 5_000;
const READY_FETCH_TIMEOUT_MS = 3_000;
const OUTPUT_LINES = 50;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const stopped = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** Wrangler and the workerd it starts run in their own process group, so stopping the group stops both. */
function stop(wrangler: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') {
  if (stopped(wrangler)) return;
  try {
    process.kill(-wrangler.pid!, signal);
  } catch {
    // Already gone.
  }
}

async function stopAndWait(wrangler: ChildProcess) {
  if (stopped(wrangler)) return;
  const exited = new Promise((resolve) => wrangler.once('exit', resolve));
  stop(wrangler);
  if ((await Promise.race([exited, sleep(STOP_TIMEOUT_MS, 'late')])) === 'late') stop(wrangler, 'SIGKILL');
}

/** Keeps wrangler's last lines, to explain a failed start without printing them on a normal run. */
function keepLastLines(wrangler: ChildProcess): () => string {
  const lines: string[] = [];
  const partials = { stdout: '', stderr: '' };
  for (const stream of ['stdout', 'stderr'] as const) {
    wrangler[stream]!.on('data', (chunk: Buffer) => {
      const parts = (partials[stream] + chunk.toString()).split('\n');
      partials[stream] = parts.pop()!;
      lines.push(...parts);
      lines.splice(0, Math.max(0, lines.length - OUTPUT_LINES));
    });
  }
  return () =>
    redactCredentials([...lines, partials.stdout, partials.stderr].filter(Boolean).join('\n'), [process.env.DATABASE_URL]);
}

/** Waits until the local site answers, or fails with wrangler's last lines when it stops first or takes too long. */
async function startSite(wrangler: ChildProcess, origin: string, output: () => string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (stopped(wrangler)) {
      throw new Error(`wrangler dev stopped (${wrangler.exitCode ?? wrangler.signalCode}):\n${output()}`);
    }
    const status = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(READY_FETCH_TIMEOUT_MS) }).then(
      (response) => response.status,
      () => null,
    );
    if (status === 200) return;
    await sleep(500);
  }
  throw new Error(`The site did not answer within ${START_TIMEOUT_MS / 1000} s:\n${output()}`);
}

const command = readRenderCommand(process.argv.slice(2), process.env);
const store = command.out !== null ? dirStore(command.out) : s3Store(command.bucket!);

if (command.printCommit) {
  const commit = await store.readCommit();
  if (commit) process.stdout.write(`${commit}\n`);
} else {
  if (!existsSync(WRANGLER_CONFIG)) throw new Error(`${WRANGLER_CONFIG} is missing: run pnpm build first.`);
  // The commit is the deployed one: loads must render with it even when this run fails.
  if (command.commit) await store.writeCommit(command.commit);
  const { db, close } = openDb();
  const addresses = await listPageAddresses(db).finally(close);

  const [port, inspectorPort] = [await freePort(), await freePort()];
  // Its own local state, so a render never shares .wrangler/state with `pnpm dev` in the same checkout.
  const state = mkdtempSync(join(tmpdir(), 'ludilist-render-'));
  const wrangler = spawn(
    'node_modules/.bin/wrangler',
    ['dev', '-c', WRANGLER_CONFIG, '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspectorPort), '--persist-to', state],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: wranglerEnv(process.env) },
  );
  const onSignal = (signal: NodeJS.Signals) => {
    stop(wrangler);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  process.once('exit', () => {
    stop(wrangler, 'SIGKILL');
    rmSync(state, { recursive: true, force: true });
  });
  const output = keepLastLines(wrangler);
  try {
    const origin = `http://127.0.0.1:${port}`;
    await startSite(wrangler, origin, output);
    log.info({ addresses: addresses.length }, 'Site started, rendering');
    const report = await runRender({
      addresses,
      fetchPage: (path, init) => fetch(`${origin}${path}`, init),
      store,
      allowDeletions: command.allowDeletions,
      purge: command.site ? () => purgeSite(command.site!) : async () => {},
    });
    if (report.errors > 0) process.exitCode = 1;
  } finally {
    await stopAndWait(wrangler);
  }
}
