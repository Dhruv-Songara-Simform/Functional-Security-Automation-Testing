import { loadEnvironment } from './environment.config';

const env = loadEnvironment();

/** Generic crawl and generation limits. Nothing in here is website-specific. */
export const agentConfig = {
  discovery: {
    maxPages: env.AGENT_MAX_PAGES,
    maxDepth: env.AGENT_MAX_DEPTH,
    /** Pages sharing one URL template (/product/:id) that are visited before the rest are skipped. */
    maxPagesPerTemplate: 3,
    maxElementsPerPage: 50,
    /** Script-driven links and buttons clicked per page to find routes that have no href. */
    maxClickProbesPerPage: 6,
    navigationTimeoutMs: 30_000,
    settleQuietMs: 400,
    settleMaxMs: 5_000,
    maxSitemapUrls: 200,
  },
  generation: {
    maxNavLinkTests: 12,
    maxLinksPerBrokenLinkTest: 40,
    maxBoundaryLength: 100,
    maxApiTests: 10,
  },
  traceAuthenticated: env.AGENT_TRACE_AUTHENTICATED,
} as const;
