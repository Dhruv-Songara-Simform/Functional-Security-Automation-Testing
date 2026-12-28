import type { Diagnostics } from '../types';

export interface NetworkSignals {
  serverErrors: string[];
  clientErrors: string[];
  authErrors: string[];
  connectionErrors: string[];
  thirdParty: string[];
}

/** Separates the target's own network problems from those of third-party services. */
export function analyzeNetwork(d: Diagnostics | undefined, origin: string): NetworkSignals {
  const own = (url: string) => URL.canParse(url) && new URL(url).origin === origin;
  const own_ = (d?.errorResponses ?? []).filter((r) => own(r.url));
  const text = (r: { url: string; status: number }) => `HTTP ${r.status} ${r.url}`;
  return {
    serverErrors: own_.filter((r) => r.status >= 500).map(text),
    clientErrors: own_.filter((r) => r.status >= 400 && r.status < 500 && ![401, 403].includes(r.status)).map(text),
    authErrors: own_.filter((r) => [401, 403].includes(r.status)).map(text),
    connectionErrors: (d?.failedRequests ?? []).filter((r) => own(r.url)).map((r) => `${r.error} ${r.url}`),
    thirdParty: [
      ...(d?.errorResponses ?? []).filter((r) => !own(r.url)).map(text),
      ...(d?.failedRequests ?? []).filter((r) => !own(r.url)).map((r) => `${r.error} ${r.url}`),
    ],
  };
}
