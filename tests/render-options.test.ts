import { describe, expect, it } from 'vitest';
import { readRenderCommand, wranglerEnv } from '../scripts/lib/render-options';

const bucketEnv = {
  PAGES_S3_ENDPOINT: 'https://store.example',
  PAGES_BUCKET: 'pages',
  PAGES_ACCESS_KEY_ID: 'key',
  PAGES_SECRET_ACCESS_KEY: 'secret',
};

describe('readRenderCommand', () => {
  it('should render into a folder without any bucket or purge variable', () => {
    expect(readRenderCommand(['--out', 'pages'], {})).toEqual({
      printCommit: false,
      out: 'pages',
      allowDeletions: false,
      commit: null,
      bucket: null,
      site: null,
    });
  });

  it('should render into the bucket, then purge the site, by default ludilist.com', () => {
    const command = readRenderCommand(['--allow-deletions', '--commit', 'abc123'], { ...bucketEnv, PURGE_TOKEN: 'token' });

    expect(command).toMatchObject({ out: null, allowDeletions: true, commit: 'abc123' });
    expect(command.bucket).toEqual({ endpoint: 'https://store.example', bucket: 'pages', accessKeyId: 'key', secretAccessKey: 'secret' });
    expect(command.site).toEqual({ siteUrl: 'https://ludilist.com', token: 'token' });
  });

  it('should purge the site named by SITE_URL', () => {
    const command = readRenderCommand([], { ...bucketEnv, PURGE_TOKEN: 'token', SITE_URL: 'http://localhost:4322' });

    expect(command.site?.siteUrl).toBe('http://localhost:4322');
  });

  it('should require the bucket variables without a folder', () => {
    expect(() => readRenderCommand([], { PURGE_TOKEN: 'token' })).toThrow('PAGES_S3_ENDPOINT is missing');
  });

  it('should require the purge token to render into the bucket', () => {
    expect(() => readRenderCommand([], bucketEnv)).toThrow('PURGE_TOKEN is missing');
  });

  it('should read the recorded commit from the bucket without a purge token', () => {
    expect(readRenderCommand(['--print-commit'], bucketEnv)).toMatchObject({ printCommit: true, site: null });
  });

  it('should refuse an unknown option or argument', () => {
    expect(() => readRenderCommand(['--outt', 'pages'], {})).toThrow();
    expect(() => readRenderCommand(['--out', 'pages', 'extra'], {})).toThrow();
  });
});

describe('wranglerEnv', () => {
  it('should give the local site its database and what node needs, but no secret of the render', () => {
    const env = wranglerEnv({
      ...bucketEnv,
      PATH: '/usr/bin',
      HOME: '/home/someone',
      DATABASE_URL: 'postgres://localhost/ludilist',
      PURGE_TOKEN: 'token',
      SITE_URL: 'https://ludilist.example',
      CLOUDFLARE_API_TOKEN: 'cloudflare',
    });

    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/someone',
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: 'postgres://localhost/ludilist',
      WRANGLER_SEND_METRICS: 'false',
    });
  });
});
