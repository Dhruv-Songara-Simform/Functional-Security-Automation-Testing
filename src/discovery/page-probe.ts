/**
 * Runs inside the page. Kept as source text because TypeScript loaders rewrite functions
 * in ways that break when they are serialised into a browser.
 *
 * Reads structure only: it never collects field values, cookies or storage. Each element of
 * interest gets a temporary data-aata-idx attribute so locators can be checked against it.
 */
export const PAGE_PROBE = String.raw`(() => {
  let counter = 0;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const labelOf = (el) => clean([...(el.labels || [])].map((l) => {
    const c = l.cloneNode(true);
    c.querySelectorAll('input,select,textarea,button').forEach((n) => n.remove());
    return c.textContent;
  }).join(' '));
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    const labelled = by && clean(by.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' '));
    return clean(el.getAttribute('aria-label')) || labelled || labelOf(el)
      || (el.tagName === 'INPUT' ? (/^(submit|button|reset)$/.test(el.type) ? clean(el.value) : '') : clean(el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ? '' : el.innerText))
      || clean((el.querySelector && el.querySelector('img[alt]') || { alt: '' }).alt)
      || clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'))
      || clean((el.getAttribute('data-testid') || el.getAttribute('data-test') || '').replace(/[-_]+/g, ' '));
  };
  const roleOf = (el) => {
    const r = el.getAttribute('role');
    if (r) return r.split(' ')[0];
    const t = el.tagName;
    if (t === 'A') return el.hasAttribute('href') ? 'link' : '';
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
    if (t === 'INPUT' && /^(submit|button|reset|image)$/.test(el.type)) return 'button';
    if (/^H[1-6]$/.test(t)) return 'heading';
    return '';
  };
  const stable = (v) => v && v.length < 60 && !/\d{3,}|:|^(ember|react|radix|mui|headlessui)/i.test(v);
  const mark = (el) => {
    if (!el.hasAttribute('data-aata-idx')) el.setAttribute('data-aata-idx', String(++counter));
    return el.getAttribute('data-aata-idx');
  };
  const candidates = (el) => {
    const out = [];
    for (const a of ['data-testid', 'data-test', 'data-test-id', 'data-qa', 'data-cy']) {
      const v = el.getAttribute(a);
      if (v) { out.push({ strategy: 'testid', key: a, value: v }); break; }
    }
    const role = roleOf(el), name = nameOf(el);
    if (role && name && name.length <= 80) out.push({ strategy: 'role', key: role, value: name });
    const field = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && role !== 'button';
    if (field) {
      const label = clean(el.getAttribute('aria-label')) || labelOf(el);
      if (label && label.length <= 80) out.push({ strategy: 'label', value: label });
      if (el.placeholder) out.push({ strategy: 'placeholder', value: el.placeholder });
    }
    if (stable(el.id)) out.push({ strategy: 'id', value: el.id });
    if (field && el.name) out.push({ strategy: 'name', value: el.name });
    if (!field && !role && name && name.length <= 60) out.push({ strategy: 'text', value: name });
    const f = el.form || el.closest('form');
    if (f && /^(INPUT|BUTTON)$/.test(el.tagName) && /^(submit|image)$/.test(el.type)) {
      const base = f.id && stable(f.id) ? 'form#' + CSS.escape(f.id) : f.getAttribute('action') ? 'form[action=' + JSON.stringify(f.getAttribute('action')) + ']' : 'form';
      out.push({ strategy: 'css', value: base + ' [type="' + el.type + '"]' });
    }
    return out;
  };
  const el = (e) => ({
    idx: mark(e), name: nameOf(e).slice(0, 100), role: roleOf(e), visible: visible(e), candidates: candidates(e),
    href: e.tagName === 'A' ? e.getAttribute('href') || '' : undefined,
    inNav: !!e.closest('nav,header,[role=navigation],[role=banner],aside'),
    opensDialog: e.getAttribute('aria-haspopup') === 'dialog' || (e.getAttribute('data-bs-toggle') || e.getAttribute('data-toggle')) === 'modal',
    expandable: e.hasAttribute('aria-expanded') || e.hasAttribute('aria-haspopup'),
    navigates: /location|navigate|router|href/i.test(e.getAttribute('onclick') || ''),
    disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true',
    inForm: !!(e.form || e.closest('form')),
    submits: e.type === 'submit' || e.type === 'image',
    newTab: e.getAttribute('target') === '_blank',
  });

  const fieldInfo = (f) => ({
    idx: mark(f), candidates: candidates(f), name: nameOf(f) || f.name || f.id || f.type, tag: f.tagName.toLowerCase(),
    type: f.type || 'text', required: !!f.required || f.getAttribute('aria-required') === 'true', nativeRequired: !!f.required,
    min: f.min || undefined, max: f.max || undefined,
    maxLength: f.maxLength > 0 ? f.maxLength : undefined, minLength: f.minLength > 0 ? f.minLength : undefined,
    pattern: f.pattern || undefined, accept: f.accept || undefined,
    options: f.tagName === 'SELECT' ? [...f.options].slice(0, 30).map((o) => ({ value: o.value, label: clean(o.label) })) : undefined,
    visible: visible(f), autocomplete: f.autocomplete || '', rawName: f.name || '',
  });
  const formInfo = (form, fields, submit) => ({
    id: form ? form.id : '', name: form ? clean(form.getAttribute('aria-label')) || form.getAttribute('name') || form.id || '' : '',
    method: form ? (form.getAttribute('method') || 'get').toLowerCase() : 'script',
    hasMethod: !!(form && form.getAttribute('method')), hasAction: !!(form && form.getAttribute('action')),
    action: form && form.getAttribute('action') ? new URL(form.getAttribute('action'), location.href).href : location.href,
    noValidate: !!(form && form.noValidate), role: form ? form.getAttribute('role') || '' : '',
    hiddenFieldNames: form ? [...form.querySelectorAll('input[type=hidden]')].map((h) => h.name || h.id).filter(Boolean) : [],
    fields: fields.map(fieldInfo), submit: submit ? el(submit) : undefined,
    heading: clean((form && form.querySelector('h1,h2,h3,legend') || {}).textContent),
  });
  const FIELD = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea';
  const submitOf = (root) => [...root.querySelectorAll('button,input[type=submit],input[type=image]')]
    .filter(visible).find((b) => b.type === 'submit' || b.type === 'image');
  const forms = [...document.forms].map((f) => formInfo(f, [...f.querySelectorAll(FIELD)], submitOf(f)));
  const loose = [...document.querySelectorAll(FIELD)].filter((f) => !f.form);
  const looseInputs = loose.filter((f) => f.tagName !== 'SELECT');

  const meta = (s) => { const m = document.querySelector(s); return m ? m.content : ''; };
  const heading = [...document.querySelectorAll('h1,h2')].find((h) => visible(h) && clean(h.innerText));
  const main = document.querySelector('main,[role=main]') || document.body;
  const text = clean(main ? main.innerText : '');
  const next = [...document.querySelectorAll('a[rel=next],a,button')].filter(visible)
    .find((e) => (e.rel === 'next' || /^(next( page)?|›|»|>)$/i.test(nameOf(e))) && !e.disabled && e.getAttribute('aria-disabled') !== 'true');
  const loginish = (f) => !!f && !!f.querySelector('input[type=password]');

  return {
    title: document.title, description: meta('meta[name=description]'),
    heading: heading ? el(heading) : undefined,
    links: [...document.querySelectorAll('a[href]')].map((a) => a.href),
    elements: [...document.querySelectorAll('a,button,summary,[role=button],[role=link],[role=tab],[role=menuitem],input[type=button]')]
      .filter(visible).slice(0, 400).map(el),
    forms, looseFields: looseInputs.length ? formInfo(null, looseInputs, undefined) : undefined,
    selects: [...document.querySelectorAll('select')].filter((s) => visible(s) && !loginish(s.form) && s.options.length > 1)
      .map((s) => ({ ...fieldInfo(s), inPostForm: !!(s.form && s.form.method === 'post') })),
    pagination: next ? el(next) : undefined,
    tables: [...document.querySelectorAll('table')].filter(visible).slice(0, 10).map((t) => ({
      headers: [...t.querySelectorAll('th')].slice(0, 20).map((h) => clean(h.innerText)).filter(Boolean), rows: t.querySelectorAll('tbody tr').length })),
    iframes: [...document.querySelectorAll('iframe[src]')].map((f) => f.src),
    downloads: [...document.querySelectorAll('a[download][href]')].map((a) => a.href),
    imageCount: document.images.length,
    words: [...new Set((clean([...main.querySelectorAll('h1,h2,h3,h4,li a,td')].slice(0, 60).map((n) => n.textContent).join(' ')).match(/[A-Za-z]{4,15}/g) || []))].slice(0, 30),
    text: text.slice(0, 3000),
  };
})()`;

/** Resolves once the DOM has been quiet for quietMs, or after maxMs. Condition-based, not a fixed sleep. */
export const settleScript = (quietMs: number, maxMs: number) => `new Promise((resolve) => {
  let timer = setTimeout(done, ${quietMs});
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, ${quietMs}); });
  const limit = setTimeout(done, ${maxMs});
  function done() { observer.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(true); }
  observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
})`;

export interface ProbeElement {
  idx: string;
  name: string;
  role: string;
  visible: boolean;
  candidates: import('../types').LocatorSpec[];
  href?: string;
  inNav: boolean;
  opensDialog: boolean;
  expandable: boolean;
  navigates: boolean;
  disabled: boolean;
  inForm: boolean;
  submits: boolean;
  newTab: boolean;
}

export interface ProbeField extends Omit<import('../types').FieldInfo, 'locator'> {
  idx: string;
  candidates: import('../types').LocatorSpec[];
  nativeRequired: boolean;
  autocomplete: string;
  rawName: string;
  inPostForm?: boolean;
}

export interface ProbeForm {
  id: string;
  name: string;
  method: string;
  hasMethod: boolean;
  hasAction: boolean;
  action: string;
  noValidate: boolean;
  role: string;
  hiddenFieldNames: string[];
  fields: ProbeField[];
  submit?: ProbeElement;
  heading: string;
}

export interface ProbeResult {
  title: string;
  description: string;
  heading?: ProbeElement;
  links: string[];
  elements: ProbeElement[];
  forms: ProbeForm[];
  looseFields?: ProbeForm;
  selects: ProbeField[];
  pagination?: ProbeElement;
  tables: { headers: string[]; rows: number }[];
  iframes: string[];
  downloads: string[];
  imageCount: number;
  words: string[];
  text: string;
}
