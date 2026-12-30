// Shared helpers: run folders, .env, redaction. Generated files never import this directly.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
export const RUNS = path.join(ROOT, 'runs');
export const SESSION = path.join(ROOT, '.session');
export const PORT = 9333; // also in .mcp.json, so that Playwright MCP attaches to the same browser

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // .env is optional.
}
const env = (name) => process.env[name]?.trim() || undefined;
export const account = () => (env('AGENT_TEST_USERNAME') && env('AGENT_TEST_PASSWORD') ? { username: env('AGENT_TEST_USERNAME'), password: env('AGENT_TEST_PASSWORD') } : undefined);
export const zapSettings = () => (env('ZAP_API_URL') ? { url: env('ZAP_API_URL'), key: env('ZAP_API_KEY') } : undefined);

export const fail = (message) => {
  throw new Error(message);
};

/** Resolves "<site>/<run>". The strict pattern keeps every path inside runs/. */
export function openRun(ref) {
  if (!/^[a-z0-9-]+\/run-\d{3,}$/.test(ref ?? '')) fail('Give the run as --run <site>/<run>, for example --run example-com/run-001');
  const dir = path.join(RUNS, ...ref.split('/'));
  const file = path.join(dir, 'run.json');
  if (!fs.existsSync(file)) fail(`There is no run ${ref}. Create one with: npm run qa -- create --url <url>`);
  return { ref, dir, info: JSON.parse(fs.readFileSync(file, 'utf8')), storageState: path.join(SESSION, `storage-state-${ref.replace('/', '-')}.json`) };
}

export function readJson(run, name, fallback) {
  const file = path.join(run.dir, name);
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fail(`${name} is not valid JSON: ${e.message}`);
  }
}

export function writeJson(run, name, value) {
  const file = path.join(run.dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(redact(value), null, 2)}\n`);
  return file;
}

const PATTERNS = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]'],
  [/\b((?:set-)?cookie\s*:\s*[^=;\s]+=)[^;\r\n]+/gi, '$1[REDACTED]'],
  [/([?&;](?:api_?key|token|access_token|id_token|refresh_token|password|passwd|secret|session(?:id)?|sid)=)[^&\s"'#<]+/gi, '$1[REDACTED]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
];

/** Removes the configured secrets and common token formats from every string in a value. */
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v)]));
  if (typeof value !== 'string') return value;
  let out = value;
  for (const secret of [env('AGENT_TEST_PASSWORD'), env('ZAP_API_KEY')]) {
    // Short plain words such as "demo" are not masked: that would damage ordinary text.
    if (secret && secret.length >= 4 && !/^[a-z]{1,10}$/i.test(secret)) out = out.replaceAll(secret, '[REDACTED]').replaceAll(encodeURIComponent(secret), '[REDACTED]');
  }
  for (const [re, to] of PATTERNS) out = out.replace(re, to);
  return out;
}
