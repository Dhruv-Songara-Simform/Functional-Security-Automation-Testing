---
name: pom-code-generation
description: Generate Playwright TypeScript page objects and specs from the test cases of a run, and validate them. Use after test cases were generated or changed.
---

# POM code generation

## Purpose

Compile test cases into page objects, a shared navigation component, specs and test data. Generators: `src/generation/page-object-generator.ts` and `test-spec-generator.ts`.

## When to use it

After every change of the test cases.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- `functional-test-cases.json`

## Steps

1. Generate and validate: `npm run stage -- generate-code validate-code --run <site>/<run>`.
2. Validation compiles the TypeScript and makes Playwright load every spec. Continue only when both stages are completed.
3. Look at one page object and its spec to see that names and locators make sense.

## MCP tools

None. The stage command does the work.

## Expected outputs

- `tests/pages/*.page.ts`, `tests/components/`, `tests/specs/*.spec.ts`, `tests/test-data/`

## Error handling

- A compile error is a defect in the generator. Fix `src/generation/` and add a unit test. Do not patch the generated file, because the next run overwrites it.
- A poor locator comes from the page. Prefer asking for a `data-testid` over adding a brittle selector.

## Security considerations

- Website text reaches the code only through `JSON.stringify`. Keep that rule in every generator change.
- Generated files never contain credentials.

## Where files go

- `artifacts/<site>/<run>/``tests/`
