/**
 * Removes credentials from a tool's output before it goes into an error or a log: each of `secrets` wherever it
 * appears, and the user and password of any PostgreSQL connection string.
 */
export function redactCredentials(text: string, secrets: (string | undefined)[]): string {
  let redacted = text;
  for (const secret of secrets) if (secret) redacted = redacted.replaceAll(secret, '[redacted]');
  return redacted.replace(/(postgres(?:ql)?:\/\/)[^\s/@]+@/g, '$1[redacted]@');
}
