import { expect, test } from '@framework/fixtures/agent-fixtures';

/**
 * Framework self-check: a separate Playwright Test process must see the cookie that the
 * agent process placed in the managed session. Run through tests/integration/session.test.ts.
 */
test('SELF-1 | test process shares the agent browser session', async ({ context }) => {
  const cookies = await context.cookies('http://session-check.invalid/');
  expect(cookies.map((c) => c.name)).toContain(process.env.AGENT_SESSION_MARKER);
});
