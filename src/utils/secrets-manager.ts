/**
 * Holds secrets in memory only and removes them from anything that is about to be
 * logged or written to disk.
 */
const registered = new Set<string>();

export function registerSecret(value: string | undefined): void {
  // Short or plain-dictionary-word passwords ("demo", "password") are not masked: replacing them would
  // corrupt ordinary text and reveal the password by its absence. Credentials are never written
  // to artifacts in the first place; this is the second line of defence.
  if (value && value.length >= 4 && !/^[a-z]{1,10}$/i.test(value)) registered.add(value);
}

const PATTERNS: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]'],
  [/\b((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  [
    /([?&;](?:api_?key|token|access_token|id_token|refresh_token|password|passwd|secret|signingKey|session(?:id)?|sid)=)[^&\s"'#<]+/gi,
    '$1[REDACTED]',
  ],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
];

export function redact(text: string): string {
  let out = text;
  for (const secret of [...registered].sort((a, b) => b.length - a.length)) {
    out = out.replaceAll(secret, '[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.replaceAll(encoded, '[REDACTED]');
  }
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

/** Redacts every string value (not keys) inside a JSON-compatible structure. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  }
  return value;
}

export interface Credentials {
  username: string;
  password: string;
}

export function registerCredentials(c: Credentials): Credentials {
  registerSecret(c.password);
  return c;
}
