import { parseArgs } from 'node:util';
import type { SecurityScope } from '../types';

export interface AgentOptions {
  url?: string;
  resume?: string;
  nonInteractive: boolean;
  headed?: boolean;
  allowFormSubmission: boolean;
  environment?: SecurityScope['environment'];
  security?: 'skip' | 'passive' | 'active';
  authorizedBy?: string;
  excludedPaths: string[];
  allowedPaths: string[];
  additionalHosts: string[];
  storedInput: boolean;
}

export const OPTIONS_HELP = `
Options:
  --url <url>                 Website to test (otherwise the agent asks)
  --resume <site>/<run>       Continue an interrupted run, e.g. example-com/run-001
  --headed                    Show the browser window (needed for MFA, CAPTCHA or single sign-on)
  --non-interactive           Never ask; anything that needs an answer is reported as blocked
  --environment <name>        production | staging | development
  --allow-form-submission     Submit ordinary forms with test data (staging or development only)

Security testing (asked interactively when omitted):
  --security <mode>           skip | passive | active
  --authorized-by <name>      Person who confirms the permission to test; required with --security
  --exclude-path <path>       Path that must not be tested (repeatable)
  --allow-path <path>         Restrict testing to this path (repeatable)
  --allow-host <host>         Additional approved host (repeatable)
  --stored-input              Also run checks that save test data (staging or development only)
`;

export function parseAgentOptions(argv: string[]): { options: AgentOptions; positionals: string[]; help: boolean; run?: string } {
  const { values: v, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      url: { type: 'string' },
      run: { type: 'string' },
      resume: { type: 'string' },
      'non-interactive': { type: 'boolean', default: false },
      headed: { type: 'boolean' },
      'allow-form-submission': { type: 'boolean', default: false },
      environment: { type: 'string' },
      security: { type: 'string' },
      'authorized-by': { type: 'string' },
      'exclude-path': { type: 'string', multiple: true, default: [] },
      'allow-path': { type: 'string', multiple: true, default: [] },
      'allow-host': { type: 'string', multiple: true, default: [] },
      'stored-input': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const oneOf = <T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined => {
    if (value !== undefined && !(allowed as readonly string[]).includes(value)) throw new Error(`--${name} must be one of: ${allowed.join(', ')}`);
    return value as T | undefined;
  };
  const options: AgentOptions = {
    url: v.url,
    resume: v.resume,
    nonInteractive: v['non-interactive'],
    headed: v.headed,
    allowFormSubmission: v['allow-form-submission'],
    environment: oneOf('environment', v.environment, ['production', 'staging', 'development'] as const),
    security: oneOf('security', v.security, ['skip', 'passive', 'active'] as const),
    authorizedBy: v['authorized-by']?.trim() || undefined,
    excludedPaths: v['exclude-path'],
    allowedPaths: v['allow-path'],
    additionalHosts: v['allow-host'],
    storedInput: v['stored-input'],
  };
  const test = options.environment === 'staging' || options.environment === 'development';
  if (options.allowFormSubmission && !test) throw new Error('--allow-form-submission needs --environment staging or development.');
  if (options.storedInput && (!test || options.security !== 'active')) throw new Error('--stored-input needs --security active and --environment staging or development.');
  if (options.security && options.security !== 'skip' && !options.authorizedBy) throw new Error('--security needs --authorized-by "<name>", which confirms that this person owns the application or has permission to test it.');
  for (const p of [...options.excludedPaths, ...options.allowedPaths]) if (!p.startsWith('/')) throw new Error(`Path "${p}" must start with "/".`);
  return { options, positionals, help: v.help, run: v.run };
}
