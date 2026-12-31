---
name: report-generation
description: Write the single HTML report and the Excel workbook of a run and check them. Use as the last step of a run, or after results changed.
---

# Report

`npm run qa -- report --run <ref>` writes:

- `report.html`: one self-contained enterprise report — a sidebar that navigates the sections (executive summary with KPI cards and charts, functional testing, all test cases with search and filters, failed cases and analysis, security testing with an OWASP dashboard, security findings, accessibility, exploratory, recommended fixes, coverage and limits, final assessment). Charts are computed inline SVG/CSS, so it needs no network and prints to PDF. Screenshots are embedded. The template is the `html()` function in `scripts/report.mjs`; it is presentation only — every number still comes from the result files via `collect()`, and the confirmed/suspected and passed/failed/blocked/skipped distinctions are preserved. A copy is also written to `test-results/<site>-<run>-report.html` at the top of the repository, one flat file per run (runs never overwrite each other), so anyone finds the report without opening the run folder.
- `test-cases/test-cases.md`: all test cases as a Markdown document, grouped by function, with steps and expected results. A readable companion to `test-cases/test-cases.json`.
- `test-cases.xlsx`: all test cases with results, the smoke and regression suites, security checks and issues.
- `analysis/assessment.json`: verdict and totals for the summary.

Everything for the run stays under `runs/<site>/<run>/`; only the report copy is also placed in `test-results/`. The `test-results/` folder is for the finished report alone, nothing else.

The ZAP section of the report is filled only if `npm run qa -- zap --run <ref>` ran and wrote its result into `security/results.json`. If ZAP was not run, the report says so rather than implying a clean scan. Run ZAP before the report when it is available, so its alerts are included.

## Steps

1. Run the command. If it refuses, it names the entry that is missing or not valid. Correct that file from evidence, never by inventing a value.
2. Read `analysis/assessment.json`. Check that the totals fit `results/functional.json` (automated cases) and the blocked cases in `test-cases/test-cases.json`, and that each issue is supported by its evidence.
3. Look for the same issue under two titles, for example from a check and from ZAP. Mark one as `duplicate` in `security/reviews.json`, and run the command again. A review needs the id and the exact title; the command warns if they fit no finding. If ZAP and a check rate the same weakness differently, the check counts.
4. Read "What this report does not show". If a gap in `discovery/inventory.json` was tested later, remove it there.
5. Look at the screenshots of issues. If one shows personal data, or not the problem, set `files` of that entry in `analysis/failures.json` and say so.

## Verdict

| Verdict | Rule, from top to bottom |
|---|---|
| Not ready | A confirmed Critical or High issue, or a confirmed defect in a P1 case |
| Inconclusive | Not explored, fewer than 90 % of the automated tests ran, signed-in area not tested, or a P1 test failed for an unclear reason |
| Ready with conditions | Medium or suspected severe issues, blocked P1 cases, unclear or flaky tests, security checks without a conclusion |
| Ready | None of these |

The rules are in `scripts/report.mjs`. Do not soften or change a verdict in the summary. Do not publish or send the report without being asked.
