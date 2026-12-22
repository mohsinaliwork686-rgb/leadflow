# leadflow

An n8n community node that scores new leads with Claude against your own rules, and workflows that file them in HubSpot without duplicates.

[![ci](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml/badge.svg)](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![n8n community node](https://img.shields.io/badge/n8n-community%20node-EA4B71.svg)

> **Status: in progress.** Day 2 of 3: the `LeadScore` node (Score and Draft Reply), three workflows for HubSpot,
> Slack and email, a test that runs them in n8n in Docker, and 100 hand-labelled leads. The eval comes next. See the
> [implementation plan](docs/IMPLEMENTATION_PLAN.md).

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

**Draft Reply** writes a first email for a person to check and send, from the business's own details and the
missing information Score found. It never sends anything.

## The workflows

Import them from [`workflows/`](workflows):

- **`leadflow-score-leads.json`**: a webhook for your form → Score → HubSpot: upsert the contact by email, find the
  deal by `leadflow_key`, update it or create it → link deal and contact → a Slack message for hot leads → Draft
  Reply → the draft saved on the deal. Refused leads and leads with no email stop before HubSpot.
- **`leadflow-email-inbox.json`**: new mail in an IMAP inbox → posted to the same webhook.
- **`leadflow-hubspot-setup.json`**: run once; creates the six deal properties, with `leadflow_key` unique.

A second enquiry from the same address updates the same contact and deal instead of making new ones.

## Build and test

You need Node 24, and Docker for the n8n test.

```bash
nvm use
npm ci --ignore-scripts   # skips isolated-vm's native build, which nothing here uses
npm run lint              # n8n's linter, strict mode
npm run typecheck         # the tests
npm run build
npm test                  # no network, no key: Claude is faked
npm run test:n8n          # the workflows in n8n 2.49.9 in Docker, against fake Claude, HubSpot and Slack
```

## Licence

MIT
