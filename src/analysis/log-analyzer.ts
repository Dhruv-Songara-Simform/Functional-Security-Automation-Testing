import type { Diagnostics } from '../types';

export interface LogSignals {
  pageErrors: string[];
  /** Console errors that are not just the browser repeating a failed network request. */
  consoleErrors: string[];
}

export function analyzeLogs(d: Diagnostics | undefined): LogSignals {
  const dedupe = (xs: string[]) => [...new Set(xs)].slice(0, 5);
  return {
    pageErrors: dedupe(d?.pageErrors ?? []),
    consoleErrors: dedupe((d?.consoleErrors ?? []).filter((m) => !/^Failed to load resource/i.test(m))),
  };
}
