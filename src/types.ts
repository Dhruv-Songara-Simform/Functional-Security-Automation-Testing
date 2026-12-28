/** Data contracts shared by every stage. Everything here is persisted as JSON in the run directory. */

export type LocatorStrategy = 'testid' | 'role' | 'label' | 'placeholder' | 'id' | 'name' | 'text' | 'css';

export interface LocatorSpec {
  strategy: LocatorStrategy;
  /** Attribute name for testid; ARIA role for role; unused otherwise. */
  key?: string;
  value: string;
}

export interface FieldInfo {
  name: string;
  /** The name attribute, i.e. the request parameter this field becomes. */
  param?: string;
  tag: string;
  type: string;
  required: boolean;
  min?: string;
  max?: string;
  maxLength?: number;
  minLength?: number;
  pattern?: string;
  accept?: string;
  options?: { value: string; label: string }[];
  visible: boolean;
  locator?: LocatorSpec;
}

export type FormKind = 'login' | 'registration' | 'password-reset' | 'search' | 'payment' | 'generic';

export interface FormInfo {
  kind: FormKind;
  name: string;
  method: string;
  action: string;
  noValidate: boolean;
  hasCsrfField: boolean;
  fields: FieldInfo[];
  hiddenFieldNames: string[];
  submit?: LocatorSpec;
  submitName?: string;
}

export interface ElementInfo {
  name: string;
  role: string;
  href?: string;
  inNav: boolean;
  opensDialog: boolean;
  disabled: boolean;
  locator: LocatorSpec;
}

export interface SelectInfo {
  name: string;
  purpose: 'sort' | 'filter';
  options: { value: string; label: string }[];
  locator: LocatorSpec;
}

export interface ApiCall {
  method: string;
  url: string;
  status: number;
  contentType: string;
  authenticated: boolean;
}

export interface PageInfo {
  id: string;
  /** PascalCase base used for the page object, e.g. "ProductDetail". */
  name: string;
  url: string;
  template: string;
  depth: number;
  parentUrl?: string;
  access: 'public' | 'private';
  status: number;
  title: string;
  heading?: string;
  headingLocator?: LocatorSpec;
  loadMs: number;
  links: string[];
  externalLinks: string[];
  forms: FormInfo[];
  buttons: ElementInfo[];
  navLinks: ElementInfo[];
  selects: SelectInfo[];
  pagination?: LocatorSpec;
  modalTriggers: ElementInfo[];
  tables: { headers: string[]; rows: number }[];
  downloads: string[];
  iframes: string[];
  imageCount: number;
  words: string[];
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  insecureResources: string[];
  apiCalls: ApiCall[];
  screenshot?: string;
}

export interface InaccessiblePage {
  url: string;
  reason: string;
  parentUrl?: string;
}

export interface AuthInfo {
  detected: boolean;
  loginUrl?: string;
  registrationUrl?: string;
  passwordResetUrl?: string;
  /** True when the entry URL itself is a login wall. */
  loginWall: boolean;
  status: 'not-required' | 'authenticated' | 'skipped' | 'failed' | 'blocked';
  detail?: string;
  /** Sign-in happens on another origin (single sign-on), so only a person can complete it. */
  external?: boolean;
  logoutFound?: boolean;
  /** Page the browser landed on after login. */
  landingUrl?: string;
}

export interface Inventory {
  targetUrl: string;
  baseUrl: string;
  origin: string;
  generatedAt: string;
  pages: PageInfo[];
  inaccessible: InaccessiblePage[];
  skipped: { url: string; reason: string }[];
  auth: AuthInfo;
  coverage: { visited: number; queuedNotVisited: number; limitReached: boolean; maxPages: number; maxDepth: number };
}

export type Priority = 'P1' | 'P2' | 'P3';
export type AutomationStatus = 'automated' | 'blocked';

/**
 * What the spec generator compiles into Playwright code. Test cases only ever contain
 * these declarative steps, so text taken from a website can never become source code.
 */
export type TestAction =
  | { op: 'open' }
  | { op: 'expectTitle'; title: string }
  | { op: 'expectVisible'; element: string }
  | { op: 'expectNoPageErrors' }
  | { op: 'expectNoBrokenImages' }
  | { op: 'click'; element: string }
  | { op: 'expectUrl'; url: string }
  | { op: 'goBack' }
  | { op: 'reload' }
  | { op: 'fill'; element: string; value: string }
  | { op: 'type'; element: string; value: string }
  | { op: 'fillForm'; form: string; data: Record<string, string> }
  | { op: 'select'; element: string; value: string }
  | { op: 'search'; element: string; value: string }
  | { op: 'upload'; element: string; fileName: string }
  | { op: 'expectValue'; element: string; value: string }
  | { op: 'expectMaxLength'; element: string; max: number }
  | { op: 'expectValidity'; element: string; state: 'valid' | 'valueMissing' | 'typeMismatch' | 'rangeUnderflow' | 'rangeOverflow' }
  | { op: 'expectSearchHandled'; term: string }
  | { op: 'expectSubmitAccepted'; element: string }
  | { op: 'expectDialog' }
  | { op: 'clickAndExpectNewContent'; element: string }
  | { op: 'expectTable'; headers: string[] }
  | { op: 'setViewport'; width: number; height: number }
  | { op: 'expectNoHorizontalOverflow' }
  | { op: 'expectAccessible' }
  | { op: 'expectLinksHealthy'; urls: string[] }
  | { op: 'expectNotFound'; url: string }
  | { op: 'openAndExpectApi'; path: string }
  | { op: 'expectDownload'; url: string }
  | { op: 'login'; as: 'test-account' | 'unknown-user' | 'empty'; expect: 'success' | 'rejected' }
  | { op: 'expectStillSignedIn' }
  | { op: 'logoutAndExpectLoginRequired'; url: string }
  | { op: 'expectLoginRequired'; url: string };

export interface TestCase {
  id: string;
  module: string;
  page: string;
  pageUrl: string;
  feature: string;
  scenario: string;
  type: 'smoke' | 'functional' | 'e2e' | 'positive' | 'negative' | 'boundary' | 'navigation' | 'responsive' | 'accessibility' | 'api' | 'auth';
  priority: Priority;
  preconditions: string[];
  testData: Record<string, string>;
  steps: string[];
  expectedResult: string;
  requiresAuth: boolean;
  /** Types real credentials, so no trace may be recorded. */
  usesCredentials: boolean;
  automationStatus: AutomationStatus;
  blockedReason?: string;
  actions: TestAction[];
  specFile?: string;
}

export type FailureCategory =
  | 'application-defect'
  | 'automation-defect'
  | 'locator-failure'
  | 'navigation-timeout'
  | 'authentication-failure'
  | 'network-issue'
  | 'browser-issue'
  | 'third-party-failure'
  | 'test-data-issue'
  | 'unclassified';

export interface AttemptResult {
  status: string;
  durationMs: number;
  error?: string;
  screenshot?: string;
  trace?: string;
  diagnostics?: Diagnostics;
}

export interface Diagnostics {
  url: string;
  title: string;
  pageErrors: string[];
  consoleErrors: string[];
  failedRequests: { url: string; error: string }[];
  errorResponses: { url: string; status: number; type: string }[];
  loginFormVisible: boolean;
  visibleText: string;
}

export interface TestResult {
  testCaseId: string;
  title: string;
  status: 'passed' | 'failed' | 'skipped' | 'blocked';
  /** Passed only on retry. The first failure is preserved in attempts[0]. */
  flaky: boolean;
  durationMs: number;
  actual: string;
  attempts: AttemptResult[];
  classification?: FailureCategory;
}

export interface FunctionalResults {
  startedAt: string;
  durationMs: number;
  browser: string;
  results: TestResult[];
}

export interface FailureFinding {
  testCaseId: string;
  title: string;
  error: string;
  category: FailureCategory;
  cause: string;
  /** "supported" = direct evidence; "hypothesis" = consistent with, not proven by, the evidence. */
  basis: 'supported' | 'hypothesis';
  confidence: 'high' | 'medium' | 'low';
  evidence: string[];
  suggestedFix: string;
  groupKey: string;
}

export type Severity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational';

export interface SecurityScope {
  authorized: boolean;
  authorizedBy?: string;
  authorizedAt?: string;
  reason?: string;
  environment: 'production' | 'staging' | 'development' | 'unknown';
  allowedHosts: string[];
  allowedPaths: string[];
  excludedPaths: string[];
  methods: ('passive' | 'active' | 'stored-input')[];
}

export interface SecurityTestCase {
  id: string;
  checkId: string;
  category: string;
  owasp: string;
  title: string;
  url: string;
  mode: 'passive' | 'active' | 'stored-input';
  preconditions: string[];
  testData: string;
  /** Machine-readable inputs, so an interrupted run can resume from the saved case. */
  params: Record<string, string>;
  steps: string[];
  expectedSecureBehaviour: string;
  risk: string;
  severity: Severity;
  status: 'pending' | 'passed' | 'failed' | 'blocked' | 'error' | 'not-applicable';
  detail?: string;
  evidence: string[];
}

export interface SecurityFinding {
  id: string;
  testCaseId: string;
  source: 'built-in' | 'zap';
  title: string;
  category: string;
  owasp: string;
  cwe?: string;
  severity: Severity;
  confidence: 'confirmed' | 'suspected';
  manualVerification: 'not-required' | 'required';
  urls: string[];
  evidence: string[];
  reproduction: string[];
  remediation: string;
}

export interface SecurityResults {
  startedAt: string;
  durationMs: number;
  requestsSent: number;
  tools: string[];
  cases: SecurityTestCase[];
  findings: SecurityFinding[];
}

export const STAGES = [
  'initialize',
  'explore-public',
  'authenticate',
  'explore-private',
  'inventory',
  'generate-test-cases',
  'generate-code',
  'validate-code',
  'execute-functional',
  'analyze-failures',
  'functional-report',
  'security-scope',
  'security-test-cases',
  'security-execute',
  'security-report',
  'summary',
] as const;
export type StageName = (typeof STAGES)[number];

export type StageStatus = 'completed' | 'failed' | 'blocked';

export interface RunManifest {
  websiteUrl: string;
  siteId: string;
  runId: string;
  startTime: string;
  endTime?: string;
  browserVersion?: string;
  currentStage?: StageName;
  stages: Partial<Record<StageName, { status: StageStatus; at: string; detail?: string }>>;
  generatedFiles: string[];
  counts: Record<string, number>;
  options: { allowFormSubmission: boolean };
  finalStatus: 'in-progress' | 'completed' | 'completed-with-blocked-stages' | 'failed';
}
