import type { FieldInfo } from '../types';

const NAME_VALUES: [RegExp, string][] = [
  [/first.?name|given/i, 'Test'],
  [/last.?name|surname|family/i, 'Automation'],
  [/e-?mail/i, 'qa.automation@example.com'],
  [/phone|mobile|\btel\b/i, '5550100123'],
  [/zip|postal/i, '10001'],
  [/city|town/i, 'Testville'],
  [/country/i, 'United States'],
  [/address|street/i, '1 Test Street'],
  [/company|organi[sz]ation/i, 'QA Automation Test'],
  [/user.?name|login/i, 'qa_automation'],
  [/subject|title/i, 'Automated test'],
  [/name/i, 'Test Automation'],
  [/message|comment|description|feedback|notes?/i, 'Automated test entry. Please ignore.'],
];

/**
 * A value that satisfies the field's declared constraints, or undefined when none can be derived
 * (for example an unusual pattern). Addresses use example.com and phone numbers the 555-01xx range,
 * both reserved so that no real person is contacted.
 */
export function validValue(f: FieldInfo): string | undefined {
  if (f.tag === 'select') return f.options?.find((o) => o.value && !/^(select|choose|--)/i.test(o.label))?.value;
  switch (f.type) {
    case 'checkbox':
    case 'radio':
      return 'true';
    case 'email':
      return 'qa.automation@example.com';
    case 'url':
      return 'https://example.com/';
    case 'number':
    case 'range':
      return f.min ?? f.max ?? '1';
    case 'date':
      return f.min ?? f.max ?? '2030-01-15';
    case 'time':
      return '10:30';
    case 'datetime-local':
      return f.min ?? '2030-01-15T10:30';
    case 'month':
      return '2030-01';
    case 'week':
      return '2030-W03';
    case 'color':
      return '#336699';
    case 'password':
      return 'Not-A-Real-Passw0rd!';
    case 'file':
      return undefined;
  }
  const preferred = NAME_VALUES.find(([re]) => re.test(f.name))?.[1] ?? 'Test value';
  const options = [preferred, '5550100123', '555-010-0123', '10001', 'ABC123', 'abc', 'ABC', '1', '123', '1234'];
  return options.find((v) => satisfies(f, v));
}

function satisfies(f: FieldInfo, v: string): boolean {
  if (f.maxLength && v.length > f.maxLength) return false;
  if (f.minLength && v.length < f.minLength) return false;
  if (!f.pattern) return true;
  try {
    return new RegExp(`^(?:${f.pattern})$`, 'v').test(v);
  } catch {
    return false;
  }
}

/** Value just outside a numeric limit. */
export function outOfRange(f: FieldInfo): { value: string; state: 'rangeUnderflow' | 'rangeOverflow' }[] {
  if (f.type !== 'number') return [];
  const out: { value: string; state: 'rangeUnderflow' | 'rangeOverflow' }[] = [];
  if (f.min !== undefined && Number.isFinite(Number(f.min))) out.push({ value: String(Number(f.min) - 1), state: 'rangeUnderflow' });
  if (f.max !== undefined && Number.isFinite(Number(f.max))) out.push({ value: String(Number(f.max) + 1), state: 'rangeOverflow' });
  return out;
}
