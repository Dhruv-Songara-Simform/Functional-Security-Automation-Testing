# Functional testing

## What is generated

Test cases depend on what was found on each page:

| Found | Tests |
|---|---|
| Any page | Load, script errors, phone layout, accessibility (axe-core, WCAG 2.1 A and AA), internal links |
| Images | Broken images |
| Navigation | Link targets; reload and Back |
| Form | Required fields, e-mail format, numeric limits, maximum length, valid values, file selection |
| Search | Known term, term without matches |
| Sort or filter list, pagination, dialog, table, download | One matching test each |
| JSON request by the page | Status and format |
| Login | Valid, unknown and empty sign-in, protected pages, reload, logout |

## Forms are not submitted by default

A submission can create orders, tickets or e-mails. These tests are therefore blocked. On a test system you can allow
them:

```bash
npm run agent -- --url <url> --environment staging --allow-form-submission
```

Payment, registration and password-reset forms stay blocked.

## Business scenarios

Rules cannot know that a discount applies to the third item. Add such scenarios to `supplemental-test-cases.json`, by
hand or with the `functional-testing-agent`. The format is in
[supplemental-cases.md](../.claude/skills/test-case-generation/supplemental-cases.md). Then run:

```bash
npm run stage -- generate-test-cases generate-code validate-code execute-functional analyze-failures functional-report --run <site>/<run>
```

## Execution

- Generated code must compile and load before it runs.
- Tests run one after another in the shared browser, at roughly one per second.
- A failed test is repeated once. The first failure is kept, and a pass on retry is marked.
- A test counts as passed only when its assertions passed.

## Failure analysis

Each failure gets a category, a cause, a confidence and a basis. **Supported** means that the evidence shows the cause.
**Hypothesis** means that it only fits.
