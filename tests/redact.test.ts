import { describe, expect, it } from 'vitest';
import { redactCredentials } from '../scripts/lib/redact';

describe('redactCredentials', () => {
  it('should hide a given secret wherever it appears', () => {
    const url = 'postgres://user:pass@db.example:5432/site';

    expect(redactCredentials(`connecting to ${url}\nfailed: ${url}`, [url])).toBe('connecting to [redacted]\nfailed: [redacted]');
  });

  it('should hide the user and password of any other connection string', () => {
    expect(redactCredentials('env.HYPERDRIVE postgresql://someone:secret@host/db (local)', [])).toBe(
      'env.HYPERDRIVE postgresql://[redacted]@host/db (local)',
    );
  });

  it('should leave text without credentials as it is', () => {
    expect(redactCredentials('Ready on http://127.0.0.1:8787', [undefined, ''])).toBe('Ready on http://127.0.0.1:8787');
  });
});
