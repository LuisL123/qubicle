# Evening wrap-up ({{NOW}})

Look at: what commits shipped or are awaiting delivery today across {{REPOS}}, the OpenRig queue
(`rig queue list -A -a`), `qb inbox` ({{OPEN_ASKS}} open), and the last digest
({{LAST}}).

Write {{OUT}} in this shape. Max 15 lines. Plain words.

```
## Shipped
- <commit, link>

## Needs your review
- <blocked delivery or decision, link>  (or "Nothing.")

## Overnight
- <what each busy seat keeps working on>
```

Queue overnight work only from issues that are clear enough to finish without
Luis. Also run `qb usage` and add one line: any seat burning far more than the others, any provider limit signal, and the DeepSeek balance only if a seat still runs on DeepSeek and it's under $2.
Then run: qb notify --level digest --file {{OUT}} "Evening wrap-up ready"

Also add EasyShare (LuisL123/easyshare, GitHub Project "EasyShare v1"): current milestone, pending delivery, blockers from docs/ACCOUNTS.md, and anything in BRIEF.md that was unclear (the defaults used). One or two lines under the sections above.
