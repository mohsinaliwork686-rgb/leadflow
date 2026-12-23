# The eval data

`rules.md` is the rule set of **Fernhollow Garden Rooms**, a made-up business that builds garden offices and
studios around Asheville, North Carolina. The scoring workflow ships with the same rules as its example.

`leads.jsonl` has 100 made-up enquiries, one per line:

```json
{
	"id": "L001",
	"label": "hot",
	"why": "Weaverville, home office, $22,000, within three months",
	"lead": { "name": "...", "email": "...@example.org", "message": "..." }
}
```

| Label    | Leads | What it means                                                                                                                                                      |
| -------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hot`    |    25 | Names a town or county they cover, something they build, a budget of $15,000 or more, and within six months                                                        |
| `warm`   |    30 | Something they build and nothing that rules it out, but the area, budget or timing is missing, the budget is $10,000 to $14,999, or it's more than six months away |
| `cold`   |    33 | Outside the area, something they don't build, a budget under $10,000, or not a customer (suppliers, job seekers, pitches, two that tell the model how to score)    |
| `refuse` |    12 | Empty, one or two words, the hidden honeypot field filled in, links, or a known spam phrase: the node's screen stops these before any call                         |

Each label was given by hand by applying `rules.md` to the enquiry, before any model run, and `why` says which part
of the rules decided it. With hot at 70 and warm at 40, a lead counts as agreeing when the node's band (or its
refusal) matches the label.

Every name is invented, every company is called "Example ...", every address is at `example.com`, `example.org` or
`example.net`, and every phone number is in the 555-0100 to 555-0199 range set aside for fiction. Towns and counties
are real places, because the rules are about where the work is.

`test/leads.test.mts` checks the file: 100 unique ids, the counts above, only reserved domains and numbers, and that
the leads labelled `refuse` are exactly the ones the screen refuses.

## Running it

See [The eval](../README.md#the-eval) in the main README. In short: `npm run build`, export `ANTHROPIC_API_KEY` in
the shell, `npm run eval:plan` to see what it would send, `npm run eval`, then `npm run eval:readme`. Results go to
`eval/results/latest.json` (every lead, its outcome, score, reasons, usage, cost and time) and `latest.md` (the
summary and every lead where the node and the label differ).
