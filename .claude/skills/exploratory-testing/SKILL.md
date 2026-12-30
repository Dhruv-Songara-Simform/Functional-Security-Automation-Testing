---
name: exploratory-testing
description: Explore a website by charter within a time limit and turn confirmed issues into test cases. Use after the first run of the functional tests.
---

# Exploratory testing

Find problems that planned cases miss. A charter gives a goal and a limit, not steps.

1. Write three to five charters (one or two for a site with few functions) from the riskiest functions and the weakest coverage, for example "Explore the cart with interruptions, to find lost items".
2. Explore each in the browser for about 10 minutes. Try what scripts do not: unusual order, Back in the middle, two tabs, double clicks, very long and accented text, zero results.
3. Repeat each issue once. Only then is it `confirmed`.
4. Add a case with `"source": "exploratory"` that finds the issue again, write its script and name the case in `followUpCase`. The report then shows the issue once.

## Output: `analysis/exploratory.json`

```json
[
  {
    "id": "EXP-001", "goal": "Explore the cart with interruptions, to find lost items", "minutes": 10,
    "notes": ["Back after adding an item keeps the cart"],
    "issues": [
      {
        "title": "A double click adds the item twice", "url": "https://example.com/products", "severity": "Medium", "confidence": "confirmed",
        "steps": ["Open Products", "Double-click Add to cart"], "expected": "One item", "actual": "Two items",
        "impact": "Users order too much", "evidence": "Badge shows 2, repeated twice", "fix": "Disable the button until the answer arrives",
        "files": ["evidence/double-click.png"], "followUpCase": "TC-041"
      }
    ]
  }
]
```

`minutes` is the time you really used. Write no session for work that you did not do. No attack input: that belongs to the security agent. The limits for forms and data are the same as for test cases.
