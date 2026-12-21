# leadflow

An n8n community node that scores new leads with Claude against your own rules, and workflows that file them in HubSpot without duplicates.

[![ci](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml/badge.svg)](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![n8n community node](https://img.shields.io/badge/n8n-community%20node-EA4B71.svg)

> **Status: in progress.** Day 1 of 3: the `LeadScore` node, its credential and its tests. The HubSpot and Slack
> workflows come next, then the eval. See the [implementation plan](docs/IMPLEMENTATION_PLAN.md).

## The node

`LeadScore` takes a lead (name, email, company, phone, message) and the business's rules in plain English, and adds
`leadScore` to the item. The shape, with made-up values:

```json
{
  "status": "scored",
  "score": 82,
  "band": "hot",
  "reasons": ["Budget of $28,000 is over the $15,000 line", "Wants it built by April"],
  "missingInfo": ["Whether they own the property"]
}
```

The band comes from the thresholds you set (70 and 40 by default), not from the model. Empty, too-short and spam
enquiries are refused before any call to Claude, with the rule that fired:

```json
{ "status": "refused", "refusal": { "code": "spam", "detail": "The message has 4 links." } }
```

Claude's answer is checked against a schema in code. A malformed answer, a refusal or a cut-off answer is an error
that says what was wrong, never a score.

## Build and test

You need Node 24.

```bash
nvm use
npm ci --ignore-scripts   # skips isolated-vm's native build, which nothing here uses
npm run lint              # n8n's linter, strict mode
npm run typecheck         # the tests
npm run build
npm test                  # no network, no key: Claude is faked
```

## Licence

MIT
