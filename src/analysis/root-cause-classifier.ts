import type { FailureCategory, FailureFinding, TestCase, TestResult } from '../types';
import { analyzeLogs } from './log-analyzer';
import { analyzeNetwork } from './network-analyzer';

type Verdict = Pick<FailureFinding, 'category' | 'cause' | 'basis' | 'confidence' | 'suggestedFix'>;

const verdict = (category: FailureCategory, basis: Verdict['basis'], confidence: Verdict['confidence'], cause: string, suggestedFix: string): Verdict => ({ category, basis, confidence, cause, suggestedFix });

/** These checks measure the page directly, so their failure message is itself the evidence. */
const DIRECT_OBSERVATIONS: [RegExp, string, string][] = [
  [/uncaught JavaScript errors/, 'The page throws an uncaught JavaScript exception', 'Fix the script error named in the message; the stack in the browser console shows its source.'],
  [/images that failed to load/, 'The page references images that do not load', 'Correct the image addresses or restore the missing files.'],
  [/broken internal links/, 'The page links to addresses that do not work', 'Update or remove the links listed in the message.'],
  [/content width in a/, 'The layout is wider than a phone screen', 'Find the element wider than the viewport and make it wrap, shrink or scroll inside its own container.'],
  [/serious accessibility violations/, 'axe-core found serious accessibility violations', 'Apply the axe rule guidance for each listed element.'],
  [/for a signed-out visitor/, 'A page treated as private is readable without signing in', 'Enforce the session check on the server for this route.'],
  [/a made-up user must not get in/, 'The login accepted a user that should not exist', 'Review the authentication logic immediately.'],
  [/server errors while searching/, 'The search request causes a server error', 'Inspect the server log for the failing search request.'],
  [/so the page must at least say it was not found/, 'Unknown addresses do not produce a "not found" response', 'Return HTTP 404 for unknown routes and show a clear message.'],
  [/HTTP status of/, 'The page answered with an error status', 'Check the server log for this address and confirm that the page still exists.'],
  [/validity\.(typeMismatch|valueMissing|range)/, 'The field accepted a value its own rules should refuse', 'Restore the field validation rule (required, type, min or max).'],
];

/** Rules run from the strongest evidence to the weakest. Without evidence the result stays a hypothesis. */
export function classifyFailure(result: TestResult, testCase: TestCase | undefined, origin: string): { verdict: Verdict; evidence: string[] } {
  const attempt = result.attempts[0]; // the original failure, not the retry
  const error = attempt?.error ?? '';
  const d = attempt?.diagnostics;
  const net = analyzeNetwork(d, origin);
  const logs = analyzeLogs(d);
  const evidence = [
    ...(d?.url ? [`Page at failure: ${d.url}`] : []),
    ...net.serverErrors.slice(0, 3),
    ...net.authErrors.slice(0, 3),
    ...net.connectionErrors.slice(0, 3),
    ...logs.pageErrors.slice(0, 3).map((e) => `Page error: ${e}`),
    ...logs.consoleErrors.slice(0, 2).map((e) => `Console: ${e}`),
    ...(d?.loginFormVisible ? ['A login form was visible'] : []),
  ];
  const decide = (): Verdict => {
    if (/Target (page, context or browser|closed)|browser has been closed|Browser closed|crashed/i.test(error)) {
      return verdict('browser-issue', 'supported', 'high', 'The browser session ended during the test', 'Rerun with --resume. If it repeats, check the free memory of this computer.');
    }
    if (/net::ERR_(NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION_\w+|TIMED_OUT|NETWORK_CHANGED|PROXY\w*|SSL\w*|CERT\w*)|ECONNREFUSED|ENOTFOUND|ECONNRESET/.test(error)) {
      return verdict('network-issue', 'supported', 'high', 'The browser could not reach the site', 'Check the network connection, DNS, VPN and that the site is running, then rerun.');
    }
    if (testCase?.requiresAuth && (d?.loginFormVisible || net.authErrors.length > 0)) {
      return verdict('authentication-failure', 'supported', 'high', 'The signed-in session was no longer accepted', 'Check the session lifetime and whether the account allows parallel sessions, then rerun to sign in again.');
    }
    if (testCase?.usesCredentials && /Login form|login form|error message/.test(error)) {
      return verdict('authentication-failure', 'supported', 'medium', 'The login did not succeed', 'Confirm that the test account works manually and is not locked.');
    }
    if (net.serverErrors.length > 0) {
      return verdict('application-defect', 'supported', 'high', 'The server answered with an internal error during the test', 'Inspect the server log for the failing request listed in the evidence.');
    }
    const direct = DIRECT_OBSERVATIONS.find(([re]) => re.test(error));
    if (direct) return verdict('application-defect', 'supported', 'high', direct[1], direct[2]);
    if (/strict mode violation/i.test(error)) {
      return verdict('automation-defect', 'supported', 'high', 'The generated locator matches more than one element', 'Rerun discovery so that the locator is rebuilt; adding a data-testid to the element makes it permanent.');
    }
    if (/page\.(goto|reload|goBack).*Timeout|Timeout.*exceeded[\s\S]*navigat/i.test(error)) {
      return verdict('navigation-timeout', 'supported', 'medium', 'The page did not finish loading in time', 'Compare with the load time in the inventory. If the page is always slow, treat it as a performance defect.');
    }
    if (/validity\.valid/.test(error)) {
      return verdict('test-data-issue', 'hypothesis', 'medium', 'The generated value probably does not meet a rule that the field does not declare', 'Check the field rules and supply a suitable value in a supplemental test case.');
    }
    if (/Timeout.*exceeded|toBeVisible|element\(s\) not found|waiting for (locator|getBy)/i.test(error)) {
      if (logs.pageErrors.length) {
        return verdict('application-defect', 'hypothesis', 'medium', 'A script error may have stopped the element from appearing', 'Fix the page error in the evidence first, then rerun.');
      }
      if (net.thirdParty.length) {
        return verdict('third-party-failure', 'hypothesis', 'low', 'A third-party service failed and the page may depend on it', `Check: ${net.thirdParty[0]}`);
      }
      return verdict('locator-failure', 'hypothesis', 'medium', 'The element was not found; the page may have changed since discovery', 'Compare the screenshot with the page object. If the element was renamed, rerun discovery.');
    }
    return verdict('unclassified', 'hypothesis', 'low', 'The available evidence does not identify a cause', 'Open the trace or screenshot and reproduce the steps manually.');
  };
  return { verdict: decide(), evidence };
}
