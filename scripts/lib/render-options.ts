import { parseArgs } from 'node:util';
import type { S3Env } from './page-store';

export type RenderCommand = {
  printCommit: boolean;
  /** A local folder to render into, instead of the bucket; then nothing is purged. */
  out: string | null;
  allowDeletions: boolean;
  /** The commit to record before rendering: the deployed one, which loads render with even when this run fails. */
  commit: string | null;
  /** The bucket, when there is no `out`. */
  bucket: S3Env | null;
  /** The site whose cache is purged after a render into the bucket. */
  site: { siteUrl: string; token: string } | null;
};

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is missing (see .env.example).`);
  return value;
}

/**
 * Reads `pnpm render:pages` options and the variables they need: the bucket's `PAGES_*` without `--out`, and to
 * render into it, `PURGE_TOKEN` and `SITE_URL` (default https://ludilist.com). Throws on an unknown option.
 */
export function readRenderCommand(args: string[], env: NodeJS.ProcessEnv): RenderCommand {
  const { values } = parseArgs({
    args,
    options: {
      out: { type: 'string' },
      'allow-deletions': { type: 'boolean', default: false },
      commit: { type: 'string' },
      'print-commit': { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  const out = values.out ?? null;
  const printCommit = values['print-commit'];
  const bucket =
    out === null
      ? {
          endpoint: required(env, 'PAGES_S3_ENDPOINT'),
          bucket: required(env, 'PAGES_BUCKET'),
          accessKeyId: required(env, 'PAGES_ACCESS_KEY_ID'),
          secretAccessKey: required(env, 'PAGES_SECRET_ACCESS_KEY'),
        }
      : null;
  const site =
    out === null && !printCommit ? { siteUrl: env.SITE_URL || 'https://ludilist.com', token: required(env, 'PURGE_TOKEN') } : null;
  return { printCommit, out, allowDeletions: values['allow-deletions'], commit: values.commit ?? null, bucket, site };
}
