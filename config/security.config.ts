/** Conservative, non-destructive limits applied to every security check. */
export const securityConfig = {
  /** Minimum gap between two security requests. */
  minRequestIntervalMs: 250,
  /** Hard ceiling on requests the built-in checks send in one run. */
  maxRequests: 600,
  requestTimeoutMs: 15_000,
  maxHeaderPages: 5,
  maxInjectionTargets: 8,
  maxStoredXssForms: 3,
  /** Sequential GETs used to look for rate limiting. Never aimed at a login endpoint. */
  rateLimitProbeCount: 12,
  longSessionDays: 30,
  zap: {
    maxScanMinutes: 5,
    maxTargets: 10,
    delayMs: 200,
    threadsPerHost: 1,
    /** Reflected XSS, SQL injection, external redirect. No fuzzing, DoS or time-based rules. */
    activeRuleIds: [40012, 40018, 20019],
  },
  /** Well-known documents requested only when active checks are approved. */
  exposurePaths: ['/.git/HEAD', '/.env', '/swagger.json', '/openapi.json', '/v3/api-docs', '/actuator', '/server-status'],
} as const;
