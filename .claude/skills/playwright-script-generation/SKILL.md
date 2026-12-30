---
name: playwright-script-generation
description: Write Playwright TypeScript page objects and specs for the test cases of a run, validate and run them. Use after test cases were written or changed, or to repeat tests after a correction.
---

# Playwright scripts

## Structure

```
tests/pages/<name>.page.ts             one page object for each kind of page, plus shared parts such as the header
tests/specs/<function>.spec.ts         signed-out tests
tests/specs/<function>.auth.spec.ts    tests that start signed in
```

```ts
import { expect, test } from '@playwright/test';
import { ProductsPage } from '../pages/products.page';

test('TC-001 Sorting by price puts the cheapest product first', async ({ page }) => {
  const products = new ProductsPage(page);
  await products.open();
  await products.sortBy('Price (low to high)');
  await expect(products.prices()).toHaveText(['20 EUR', '27 EUR', '34 EUR']);
});
```

## Rules for good scripts

1. Each automated case has a test, and its title starts with the case id. For several values, write one test for each value with the same id. The worst result counts for the case.
2. Locators, in this order: role with name, label, test id, text. CSS only when nothing else is stable. Never XPath by position. Confirm each locator in the browser.
3. Locators and actions are in page objects. Assertions are in specs.
4. Wait for a state with `expect(...)`, never for a time.
5. Assert the result that the user wants, with the exact value.
6. Tests do not depend on each other. A test that changes the cart or other shared state puts it back. All `*.auth.spec.ts` files share one account.
7. Close cookie banners and welcome dialogs in the page object, not in each test.
8. Open pages with paths, such as `page.goto('/products')`. If the website is in a subfolder, write the full path. The configuration sets the base address.
9. Put website text into code only as a quoted string, with quotes and backslashes escaped.
10. For accessibility use `@axe-core/playwright` with the tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`. Compare the list of violated rule ids with an empty list, so that the report names the rule.
11. For uploads, make the file in the test: `setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('test') })`.
12. If something is missing at run time, use `test.skip(condition, 'reason')`. The reason appears in the report.

## Run

```
npm run qa -- check --run <ref>                 types, ids, cases without a script
npm run qa -- test --run <ref>                  all tests
npm run qa -- test --run <ref> --grep TC-007    only some; other results stay
```

`test` allows two attempts for each test. One that passes only on the second is reported as "flaky". For many tests, use a timeout of 600000 ms or run it in the background.

## When a test fails

Find out who is wrong before you change anything.

- **The script is wrong** (locator, timing, wrong assumption about the page): confirm it in the browser, correct the script and repeat that test. Two rounds at most, then leave it for the failure analysis.
- **The website is wrong**: leave the test as it is. This is the result that the user needs.

Never weaken, skip or delete an assertion to get a pass. Finish with one full run after the last correction, so that all results belong together.
