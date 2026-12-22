/**
 * Renders every page of the site ahead of time and stores the ones that changed (see docs/ARCHITECTURE.md,
 * "Pages stored ahead of time"):
 *   pnpm render:pages [--allow-deletions] [--commit <sha>]   into the bucket, then purges the site's cache
 *   pnpm render:pages --out <dir>                            into a local folder, to look at the pages
 *   pnpm render:pages --print-commit                         prints the commit the stored pages come from, if any
 * Needs a built site (`pnpm build`), which it runs locally with wrangler against DATABASE_URL. Reads the bucket's
 * PAGES_* variables without --out, and to render into it PURGE_TOKEN and SITE_URL (default https://ludilist.com).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { listPageAddresses } from './lib/page-addresses';
import { dirStore, s3Store } from './lib/page-store';
import { purgeSite } from './lib/purge';
import { readRenderCommand } from './lib/render-options';
import { runRender } from './lib/render-run';

const WRANGLER_CONFIG = 'dist/server/wrangler.json';
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 5_000;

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

/** Wrangler and the workerd it starts run in their own process group, so stopping the group stops both. */
function stop(wrangler: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') {
  if (wrangler.exitCode !== null || wrangler.signalCode !== null) return;
  try {
    process.kill(-wrangler.pid!, signal);
  } catch {
    // Already gone.
  }
}

async function stopAndWait(wrangler: ChildProcess) {
  if (wrangler.exitCode !== null || wrangler.signalCode !== null) return;
  const exited = new Promise((resolve) => wrangler.once('exit', resolve));
  stop(wrangler);
  if ((await Promise.race([exited, sleep(STOP_TIMEOUT_MS, 'late')])) === 'late') stop(wrangler, 'SIGKILL');
}

/** Waits until the local site answers, or fails when wrangler stops first. */
async function startSite(wrangler: ChildProcess, origin: string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (wrangler.exitCode !== null) throw new Error(`wrangler dev stopped (exit ${wrangler.exitCode})`);
    const status = await fetch(`${origin}/robots.txt`).then(
      (response) => response.status,
      () => null,
    );
    if (status === 200) return;
    await sleep(500);
  }
  throw new Error(`The site did not answer within ${START_TIMEOUT_MS / 1000} s`);
}

const command = readRenderCommand(process.argv.slice(2), process.env);
const store = command.out !== null ? dirStore(command.out) : s3Store(command.bucket!);

if (command.printCommit) {
  const commit = await store.readCommit();
  if (commit) process.stdout.write(`${commit}\n`);
} else {
  if (!existsSync(WRANGLER_CONFIG)) throw new Error(`${WRANGLER_CONFIG} is missing: run pnpm build first.`);
  const { db, close } = openDb();
  const addresses = await listPageAddresses(db).finally(close);

  const [port, inspectorPort] = [await freePort(), await freePort()];
  const wrangler = spawn(
    'node_modules/.bin/wrangler',
    ['dev', '-c', WRANGLER_CONFIG, '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspectorPort)],
    {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: process.env.DATABASE_URL, WRANGLER_SEND_METRICS: 'false' },
    },
  );
  const onSignal = (signal: NodeJS.Signals) => {
    stop(wrangler);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  process.once('exit', () => stop(wrangler, 'SIGKILL'));
  try {
    const origin = `http://127.0.0.1:${port}`;
    await startSite(wrangler, origin);
    log.info({ addresses: addresses.length }, 'Site started, rendering');
    const report = await runRender({
      addresses,
      fetchPage: (path, init) => fetch(`${origin}${path}`, init),
      store,
      allowDeletions: command.allowDeletions,
      purge: command.site ? () => purgeSite(command.site!) : async () => {},
    });
    if (report.errors > 0) process.exitCode = 1;
    else if (command.commit) await store.writeCommit(command.commit);
  } finally {
    await stopAndWait(wrangler);
  }
}
