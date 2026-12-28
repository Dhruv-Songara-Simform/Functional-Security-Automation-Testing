import { redact } from './secrets-manager';

/** Raised when work cannot proceed for a reason that is not a defect (missing approval, credentials...). */
export class BlockedError extends Error {
  override name = 'BlockedError';
}

export function errorMessage(e: unknown): string {
  return redact(e instanceof Error ? e.message : String(e));
}

export async function retry<T>(
  fn: () => Promise<T>,
  opts: { attempts: number; delayMs: number; shouldRetry?: (e: unknown) => boolean },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= opts.attempts || (opts.shouldRetry && !opts.shouldRetry(e))) throw e;
      await new Promise((r) => setTimeout(r, opts.delayMs * attempt));
    }
  }
}
