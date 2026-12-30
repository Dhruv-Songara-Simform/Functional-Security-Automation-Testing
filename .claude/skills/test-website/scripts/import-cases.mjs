import fs from 'node:fs';
import path from 'node:path';
import { fail, writeJson } from './lib.mjs';

/** Small CSV reader: quotes, doubled quotes, line breaks in quotes, comma or semicolon. */
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const separator = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === separator || c === '\n') {
      rows.at(-1).push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}

/** The first row with two or more filled cells is the heading. Every later non-empty row is one record. */
function records(sheet, rows) {
  const filled = (r) => r.filter((c) => String(c ?? '').trim()).length;
  const head = rows.findIndex((r) => filled(r) >= 2);
  if (head < 0) return [];
  const names = rows[head].map((c, i) => String(c ?? '').trim() || `Column ${i + 1}`);
  return rows.flatMap((r, i) => (i > head && filled(r) ? [{ ref: `${sheet}!${i + 1}`, ...Object.fromEntries(names.map((n, k) => [n, String(r[k] ?? '').trim()]).filter(([, v]) => v)) }] : []));
}

export async function importCases(run, file) {
  if (!fs.existsSync(file)) fail(`The file does not exist: ${file}`);
  const type = path.extname(file).toLowerCase();
  if (!['.xlsx', '.csv', '.md', '.txt', '.json', '.pdf', '.feature'].includes(type)) fail(`${type || 'This file type'} is not supported. Use xlsx, csv, md, txt, json, feature or pdf. Save a Word file as PDF.`);
  const copy = path.join(run.dir, 'input', `user-test-cases${type}`);
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.copyFileSync(file, copy);
  let rows;
  if (type === '.csv') rows = records('csv', parseCsv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  if (type === '.xlsx') {
    const { default: readXlsx } = await import('read-excel-file/node');
    rows = (await readXlsx(file)).flatMap(({ sheet, data }) => records(sheet, data));
  }
  if (!rows) return `Copied to ${path.relative(run.dir, copy)}. Read it directly.`;
  if (!rows.length) fail('The file contains no rows below a heading row.');
  writeJson(run, 'input/user-test-cases.json', rows);
  return `${rows.length} rows in input/user-test-cases.json. A row can be a step of the case above it.`;
}
