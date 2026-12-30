---
name: test-case-generation
description: Design functional test cases for each function of a website with proven design techniques, and choose the smoke and regression suites. Use after discovery, or when coverage has to be extended.
---

# Test case design

Design cases that would find a real defect. "The page loads" is where testing starts, not where it ends.

## Steps

1. List the functions from `discovery/inventory.json`. Rank them: P1 stops users or costs money, P2 disturbs them, P3 is cosmetic.
2. If the run has files in `input/`, take over the user's cases first (user-test-cases skill).
3. Try each function in the browser. Note the texts, numbers and addresses that prove its result.
4. Go through the techniques below for each function, and write the cases.
5. Give each entry under `problems` in the inventory a case that shows the right behaviour.
6. Compare the cases with the inventory. Repeat until each function has a case or a reason.

## Techniques

| Technique | Question | Example |
|---|---|---|
| Main result | Does it do its job? | Adding an item sets the badge to 1, and the cart shows its name and price |
| Refusal | What happens with wrong or missing input? One case for each rule | An empty postal code shows the message, and the user stays on the form |
| Limits | What happens at and just beyond each limit? | 1, 10 and 11 in a field for 1 to 10 |
| Each option | Does each choice have its own effect? | Each sort option gives the right order |
| Decision table | Which combinations change the result? | Member and coupon, member only, coupon only, neither |
| Change of state | Can it be undone, repeated or cancelled? | Add, remove, add again |
| Persistence | Does it survive a reload, Back and another page? | The badge still shows 2 |
| Consistency | Do two places show the same value? | Price in the list, on the detail page and in the cart |
| Journey | Can a user reach the goal? | Search, choose, cart, checkout |
| Access | Who may see it? | A signed-out visitor gets the login form |

For the whole website add: navigation and broken links, unknown addresses, script errors, accessibility (axe, keyboard, focus) on each kind of page, and layout at 375, 768 and 1280 pixels.

## Quality

- One case checks one behaviour, and its title says which. A journey is the exception.
- `expected` is exact enough that two people judge the same way.
- Expected values come from rules that the website states, from common sense, or from comparing two places. If you only copied what the page shows today, write "Current behaviour:" in front.
- If a function is wrong, write the right behaviour and let the case fail.
- Cases that submit data, buy, delete or save are `blocked` unless `allowFormSubmission` in `run.json` is true. Filling and emptying a cart is allowed. Write the blocked cases anyway, so that the gap is visible.

## Suites

- `smoke`: the few cases that show the website is usable: main pages, sign-in, start of the main journey. At most about 15.
- `regression`: all P1 and P2 cases that give the same result each time.

## Output: `test-cases/test-cases.json`

```json
[
  {
    "id": "TC-001", "title": "Sorting by price puts the cheapest product first", "feature": "Product list", "page": "Products",
    "type": "functional", "priority": "P2", "source": "generated", "suites": ["regression"],
    "preconditions": ["Signed out"], "testData": "Sort option: Price (low to high)",
    "steps": ["Open Products", "Choose the sort option"], "expected": "Prices never decrease from top to bottom",
    "automation": "automated"
  }
]
```

- `type`: `functional`, `negative`, `boundary`, `e2e`, `navigation`, `ui`, `accessibility`, `responsive` or `access-control`.
- `source`: `generated`, `user` (with `sourceRefs`) or `exploratory`.
- `automation`: `automated`, or `blocked` or `manual` with a `reason`.
- `note` (optional): what a reader has to know to judge the result, for example that a case passes although the function behind it does not work. The report shows it.
- Keep an id once a script uses it.

`test-cases/test-cases.json` is the one source. The report step renders it as `test-cases/test-cases.md` (readable, grouped by function, with results) and as `test-cases.xlsx`; do not write those by hand.
