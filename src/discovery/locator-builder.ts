import type { Locator, Page } from 'playwright';
import type { LocatorSpec } from '../types';

const attr = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`;

export function toLocator(page: Page, spec: LocatorSpec): Locator {
  switch (spec.strategy) {
    case 'testid':
      return page.locator(attr(spec.key ?? 'data-testid', spec.value));
    case 'role':
      return page.getByRole(spec.key as Parameters<Page['getByRole']>[0], { name: spec.value, exact: true });
    case 'label':
      return page.getByLabel(spec.value, { exact: true });
    case 'placeholder':
      return page.getByPlaceholder(spec.value, { exact: true });
    case 'id':
      return page.locator(attr('id', spec.value));
    case 'name':
      return page.locator(attr('name', spec.value));
    case 'text':
      return page.getByText(spec.value, { exact: true });
    case 'css':
      return page.locator(spec.value);
  }
}

/** TypeScript source for the locator. Every website-supplied value passes through JSON.stringify. */
export function toCode(spec: LocatorSpec, page = 'page'): string {
  const v = JSON.stringify(spec.value);
  switch (spec.strategy) {
    case 'testid':
      return `${page}.locator(${JSON.stringify(attr(spec.key ?? 'data-testid', spec.value))})`;
    case 'role':
      return `${page}.getByRole(${JSON.stringify(spec.key)}, { name: ${v}, exact: true })`;
    case 'label':
      return `${page}.getByLabel(${v}, { exact: true })`;
    case 'placeholder':
      return `${page}.getByPlaceholder(${v}, { exact: true })`;
    case 'id':
      return `${page}.locator(${JSON.stringify(attr('id', spec.value))})`;
    case 'name':
      return `${page}.locator(${JSON.stringify(attr('name', spec.value))})`;
    case 'text':
      return `${page}.getByText(${v}, { exact: true })`;
    case 'css':
      return `${page}.locator(${v})`;
  }
}

/** Picks the first candidate that matches exactly one element, and that element is the intended one. */
export async function verifiedLocator(page: Page, idx: string, candidates: LocatorSpec[]): Promise<LocatorSpec | undefined> {
  for (const spec of candidates) {
    try {
      const locator = toLocator(page, spec);
      if ((await locator.count()) === 1 && (await locator.getAttribute('data-aata-idx', { timeout: 2_000 })) === idx) return spec;
    } catch {
      // Unknown role or detached element: try the next strategy.
    }
  }
  return undefined;
}
