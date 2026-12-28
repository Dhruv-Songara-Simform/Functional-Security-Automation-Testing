import type { FieldInfo, FormInfo, Inventory, LocatorSpec, PageInfo } from '../types';

export interface Member {
  /** Identifier used in the page object. */
  key: string;
  locator: LocatorSpec;
  description: string;
}

export interface FormModel {
  key: string;
  info: FormInfo;
  fields: { key: string; param: string; info: FieldInfo }[];
  submitKey?: string;
}

export interface PageModel {
  page: PageInfo;
  className: string;
  members: Member[];
  forms: FormModel[];
}

export interface SiteModel {
  pages: PageModel[];
  /** Links repeated across pages; generated once as a shared component. */
  navigation: (Member & { href: string })[];
}

const RESERVED = new Set(['page', 'path', 'open', 'nav', 'constructor', 'default', 'class', 'new', 'delete', 'function', 'return', 'toString']);

export function identifier(text: string, suffix: string, taken: Set<string>): string {
  const words = text
    .normalize('NFKD')
    .replace(/['’]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 5);
  let base = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('') || 'element';
  if (/^\d/.test(base)) base = `n${base}`;
  if (suffix && !base.toLowerCase().endsWith(suffix.toLowerCase())) base += suffix;
  if (RESERVED.has(base)) base += 'Item';
  let key = base;
  for (let i = 2; taken.has(key); i++) key = `${base}${i}`;
  taken.add(key);
  return key;
}

/** Single source of truth for member names, used by the test-case, page-object and spec generators. */
export function buildSiteModel(inv: Inventory): SiteModel {
  const usage = new Map<string, { count: number; name: string; href: string; locator: LocatorSpec }>();
  for (const p of inv.pages) {
    for (const l of p.navLinks) {
      const key = JSON.stringify(l.locator);
      const known = usage.get(key);
      if (known) known.count++;
      else usage.set(key, { count: 1, name: l.name, href: l.href ?? '', locator: l.locator });
    }
  }
  const shared = new Map([...usage].filter(([, u]) => u.count >= 2));
  const navKeys = new Set<string>();
  const navigation = [...shared.values()].slice(0, 40).map((u) => ({
    key: identifier(u.name, 'Link', navKeys),
    locator: u.locator,
    description: u.name,
    href: u.href,
  }));

  const pages = inv.pages.map((page): PageModel => {
    const taken = new Set<string>();
    const members: Member[] = [];
    const used = new Set<string>();
    const add = (name: string, suffix: string, locator: LocatorSpec | undefined, description = name): string | undefined => {
      if (!locator) return undefined;
      const id = JSON.stringify(locator);
      const existing = members.find((m) => JSON.stringify(m.locator) === id);
      if (existing) return existing.key;
      used.add(id);
      const key = identifier(name, suffix, taken);
      members.push({ key, locator, description });
      return key;
    };
    if (page.headingLocator) add('heading', '', page.headingLocator, page.heading);
    const formKeys = new Set<string>();
    const forms = page.forms.map((info): FormModel => {
      const key = identifier(info.name, 'Form', formKeys);
      const params = new Set<string>();
      const fields = info.fields.flatMap((f) => {
        const memberKey = add(f.name, 'Field', f.locator);
        return memberKey ? [{ key: memberKey, param: identifier(f.name, '', params), info: f }] : [];
      });
      return { key, info, fields, submitKey: add(`${info.name} submit`, 'Button', info.submit, info.submitName ?? 'Submit') };
    });
    for (const s of page.selects) add(s.name || s.purpose, 'Select', s.locator);
    if (page.pagination) add('next page', 'Link', page.pagination);
    for (const m of page.modalTriggers) add(m.name, 'Button', m.locator);
    for (const l of page.navLinks) if (!shared.has(JSON.stringify(l.locator))) add(l.name, 'Link', l.locator);
    for (const b of page.buttons.slice(0, 20)) add(b.name, 'Button', b.locator);
    return { page, className: `${page.name}Page`, members, forms };
  });
  return { pages, navigation };
}

export function memberKey(model: PageModel, locator: LocatorSpec | undefined): string | undefined {
  return locator && model.members.find((m) => JSON.stringify(m.locator) === JSON.stringify(locator))?.key;
}
