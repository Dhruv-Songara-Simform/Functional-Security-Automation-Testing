import type { Page } from 'playwright';
import { agentConfig } from '../../config/agent.config';
import type { ElementInfo, FieldInfo, FormInfo, FormKind, LocatorSpec, PageInfo, SelectInfo } from '../types';
import { verifiedLocator } from './locator-builder';
import { PAGE_PROBE, type ProbeElement, type ProbeField, type ProbeForm, type ProbeResult } from './page-probe';

const CSRF = /csrf|xsrf|authenticity_token|__requestverificationtoken|^_token$|^nonce$|_wpnonce/i;

export function classifyForm(form: ProbeForm): FormKind {
  const passwords = form.fields.filter((f) => f.type === 'password');
  const words = [form.id, form.name, form.heading, form.action, form.submit?.name ?? ''].join(' ');
  if (form.fields.some((f) => /^cc-/.test(f.autocomplete) || /card.?number|cvv|cvc/i.test(f.rawName + f.name))) return 'payment';
  if (passwords.length > 0) {
    const register = passwords.length > 1 || /regist|sign ?-?up|create (an )?account|join/i.test(words);
    return register ? 'registration' : 'login';
  }
  const inputs = form.fields.filter((f) => !['checkbox', 'radio'].includes(f.type));
  if (/forgot|reset|recover/i.test(words) && inputs.length <= 2) return 'password-reset';
  const searchy =
    form.role === 'search' ||
    inputs.some((f) => f.type === 'search' || /^(q|query|s|search|keyword|term)$/i.test(f.rawName) || /^search\b/i.test(f.name));
  if (searchy && inputs.length <= 3) return 'search';
  return 'generic';
}

/** Turns one loaded page into structured facts with locators that were verified on the live page. */
export class ComponentDetector {
  constructor(private readonly page: Page) {}

  async probe(): Promise<ProbeResult> {
    return this.page.evaluate(PAGE_PROBE) as Promise<ProbeResult>;
  }

  private locate(e: { idx: string; candidates: LocatorSpec[] }): Promise<LocatorSpec | undefined> {
    return verifiedLocator(this.page, e.idx, e.candidates);
  }

  async element(e: ProbeElement): Promise<ElementInfo | undefined> {
    const locator = await this.locate(e);
    return locator && { name: e.name, role: e.role, href: e.href, inNav: e.inNav, opensDialog: e.opensDialog, disabled: e.disabled, locator };
  }

  private async field(f: ProbeField): Promise<FieldInfo> {
    const { idx, candidates, nativeRequired, autocomplete: _a, rawName, inPostForm: _p, ...info } = f;
    return { ...info, param: rawName || undefined, required: nativeRequired, locator: f.visible ? await this.locate({ idx, candidates }) : undefined };
  }

  private async form(f: ProbeForm, index: number): Promise<FormInfo> {
    const kind = classifyForm(f);
    return {
      kind,
      name: f.name || f.heading || (kind === 'generic' ? `form ${index + 1}` : kind),
      // Without a method or an action the form is handled by script, so its HTTP method is unknown.
      method: f.hasMethod || f.hasAction ? f.method : 'script',
      action: f.action,
      noValidate: f.noValidate,
      hasCsrfField: f.hiddenFieldNames.some((n) => CSRF.test(n)),
      hiddenFieldNames: f.hiddenFieldNames,
      fields: await Promise.all(f.fields.map((x) => this.field(x))),
      submit: f.submit ? await this.locate(f.submit) : undefined,
      submitName: f.submit?.name,
    };
  }

  async details(probe: ProbeResult): Promise<
    Pick<PageInfo, 'title' | 'heading' | 'headingLocator' | 'forms' | 'buttons' | 'navLinks' | 'selects' | 'pagination' | 'tables' | 'downloads' | 'iframes' | 'imageCount' | 'words'>
  > {
    const seen = new Set<string>();
    const unique = probe.elements
      .filter((e) => {
        const key = `${e.role}|${e.name}|${e.href ?? ''}`;
        return e.name && !e.newTab && !seen.has(key) && seen.add(key);
      })
      .slice(0, agentConfig.discovery.maxElementsPerPage);
    const located = (await Promise.all(unique.map((e) => this.element(e)))).filter((e): e is ElementInfo => !!e);
    const allForms = probe.looseFields ? [...probe.forms, probe.looseFields] : probe.forms;
    const selects = await Promise.all(
      probe.selects
        .filter((s) => !s.inPostForm)
        .slice(0, 5)
        .map(async (s): Promise<SelectInfo | undefined> => {
          const locator = await this.locate(s);
          const sort = /sort|order/i.test(`${s.name} ${s.rawName}`) || /(a to z|z to a|low to high|high to low|newest|oldest)/i.test(JSON.stringify(s.options));
          return locator && { name: s.name, purpose: sort ? 'sort' : 'filter', options: s.options ?? [], locator };
        }),
    );
    const headingLocator = probe.heading && (await this.locate(probe.heading));
    return {
      title: probe.title,
      heading: probe.heading?.name,
      headingLocator,
      forms: (await Promise.all(allForms.map((f, i) => this.form(f, i)))).filter((f) => f.fields.length > 0),
      buttons: located.filter((e) => e.role === 'button'),
      navLinks: located.filter((e) => e.role === 'link' && e.inNav),
      selects: selects.filter((s): s is SelectInfo => !!s),
      pagination: probe.pagination && (await this.locate(probe.pagination)),
      tables: probe.tables,
      downloads: [...new Set(probe.downloads)],
      iframes: [...new Set(probe.iframes)],
      imageCount: probe.imageCount,
      words: probe.words,
    };
  }
}
