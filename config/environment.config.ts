import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

export const ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = z.preprocess(blankToUndefined, z.string().trim().optional());
const bool = z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true');
const int = (def: number, min: number, max: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().int().min(min).max(max).default(def));

const schema = z.object({
  AGENT_TEST_USERNAME: opt,
  AGENT_TEST_PASSWORD: opt,
  AGENT_SECOND_USERNAME: opt,
  AGENT_SECOND_PASSWORD: opt,
  AGENT_OWNED_RECORD_URLS: opt,
  AGENT_MAX_PAGES: int(40, 1, 1000),
  AGENT_MAX_DEPTH: int(4, 0, 20),
  AGENT_HEADED: bool,
  AGENT_TRACE_AUTHENTICATED: bool,
  AGENT_BROWSER_PORT: int(9333, 1024, 65535),
  ZAP_API_URL: z.preprocess(blankToUndefined, z.url().optional()),
  ZAP_API_KEY: opt,
});

export type Environment = z.infer<typeof schema>;

/** Validates process.env. Error messages name the variable but never echo its value. */
export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): Environment {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration in .env:\n${issues}`);
  }
  return parsed.data;
}
