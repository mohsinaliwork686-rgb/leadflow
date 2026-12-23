# leadflow

An n8n community node that scores new leads with Claude against your own rules, and workflows that file them in HubSpot without duplicates.

[![ci](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml/badge.svg)](https://github.com/mohsinaliwork686-rgb/leadflow/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![n8n community node](https://img.shields.io/badge/n8n-community%20node-EA4B71.svg)

A small business gets enquiries from a website form and an inbox. Someone reads each one, decides whether it's
worth a call today, types the person into the CRM and maybe tells the team. **leadflow** does the sorting inside
n8n: the `LeadScore` node scores each enquiry against the business's own rules, in plain English, with reasons and
the information that's missing; the workflows put the lead in HubSpot once, however often they write, ping Slack
for hot ones, and leave a draft reply on the deal for a person to check and send.

<!-- leadflow:result-line -->
**Result:** on 100 hand-labelled leads, claude-haiku-5-5 (effort low) agreed with the label on 97 (97.0%); on the 88 it scored, 85 (96.6%). 0 hot leads were called cold or the other way round. Cost $0.000228 per scored lead; median 1.8 s from lead to checked score. Measured 2026-12-23.
<!-- /leadflow:result-line -->

## The node

`LeadScore` has two operations.

**Score** takes a lead (name, email, company, phone, message) and the business's rules, and adds `leadScore` to the
item. The shape, with made-up values:

```json
{
  "status": "scored",
  "score": 82,
  "band": "hot",
  "reasons": ["Budget of $28,000 is over the $15,000 line", "Wants it built within three months"],
  "missingInfo": ["Whether they can host a site visit"]
}
```

plus the model, the token `usage` the API returned, and `durationMs`.

- The band comes from the thresholds you set (70 and 40 by default), not from the model.
- Empty, too-short and spam enquiries are refused **before any call to Claude**, with the rule that fired: a hidden
  honeypot field filled in, three or more links, a link with hardly any words, or a phrase from mass-mailed pitches
  (you can add your own, or turn the built-in list off if you sell SEO).

  ```json
  { "status": "refused", "refusal": { "code": "spam", "detail": "The message has 3 links." } }
  ```

- Claude is asked for JSON with a schema
  ([structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)), and the answer is
  checked again in code, because the schema can't say "0 to 100" or "at most five". A malformed answer, a refusal or
  an answer cut off at the token limit is an error that says what was wrong and quotes the start of the answer. It
  is never a score. With Continue On Fail on, it becomes an error item.
- The enquiry goes to Claude as data inside its own tags, with `<` escaped, and the prompt says it is not
  instructions. Two of the eval leads try to tell the model how to score.

**Draft Reply** writes a first email from the business's own details, asking for the missing information Score
found. It never sends anything, and it's told never to mention scores or invent prices or dates.

Options: model (`claude-haiku-5-5`), effort (`low`), max tokens (2,048, thinking included), timeout, extra spam
phrases, the honeypot field, and the source.

## Credentials

**Leadflow Anthropic API**: a Claude API key from the [Claude Console](https://platform.claude.com/), sent as
`Authorization: Bearer`, the header the [API keys page](https://platform.claude.com/docs/en/manage-claude/api-keys)
gives (it calls `x-api-key` the legacy one). The base URL is there for gateways; leave it as
`https://api.anthropic.com` otherwise. n8n tests the credential by listing models, which uses no tokens.

The node calls `POST /v1/messages` with `anthropic-version: 2026-10-21` through n8n's own
`httpRequestWithAuthentication`, so the key stays in n8n's credential store. There is no Anthropic SDK and no other
runtime dependency, which n8n requires of verified nodes.

## The workflows

Import them from [`workflows/`](workflows):

- **`leadflow-score-leads.json`**: a webhook for your form → Score → HubSpot: upsert the contact by email, find the
  deal by `leadflow_key`, update it or create it → link deal and contact → a Slack message for hot leads → Draft
  Reply → the draft saved on the deal. Refused leads and leads with no email stop before HubSpot.
- **`leadflow-email-inbox.json`**: new mail in an IMAP inbox → posted to the same webhook, so both ways in share one
  scoring chain.
- **`leadflow-hubspot-setup.json`**: run once; creates six deal properties, with `leadflow_key` unique.

**No duplicates.** Contacts are written with HubSpot's batch upsert keyed on email. Deals carry `leadflow_key`, the
lead's email, in a property HubSpot keeps unique: the workflow reads the deal by it, then updates it or creates it.
If two enquiries race, the second create fails instead of making a second deal. Updates leave the deal's stage
alone, which is why this isn't HubSpot's deal upsert: that would set the stage again on every repeat enquiry.

### Set it up

1. **Install the node.** Once it's on npm: Settings → Community nodes → Install → `n8n-nodes-leadscore`. Until then,
   on a self-hosted n8n: `npm run build && npm pack` here, then `npm install <path>/n8n-nodes-leadscore-0.1.0.tgz`
   in n8n's `~/.n8n/nodes` folder, and restart n8n.
2. **Claude:** create a Leadflow Anthropic API credential.
3. **HubSpot:** in a [developer account](https://developers.hubspot.com/), make a test account, then a
   [service key](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys)
   that can read and write contacts and deals and create deal properties. Store it in n8n's **HubSpot App Token**
   credential.
4. **Slack (optional):** create an [incoming webhook](https://api.slack.com/messaging/webhooks) for the channel.
5. Import the three workflows. Run **leadflow: HubSpot setup** once.
6. In **leadflow: score leads**, edit **Lead and settings**: your rules, thresholds, business name and details, the
   deal pipeline and stage, and the Slack webhook URL. Pick your credentials on the Claude and HubSpot nodes, and
   publish.
7. Point the form at the webhook. It takes JSON; `website` is the honeypot, a field your form hides with CSS:

```bash
curl -X POST https://your-n8n.example.com/webhook/leadflow/lead \
  -H 'content-type: application/json' \
  -d '{"name":"Robin Example","email":"robin@example.com","phone":"828-555-0142",
       "message":"Garden office in Weaverville, budget $30,000, within three months.","website":""}'
```

## The eval

`eval/` has the rules of a made-up business (garden rooms around Asheville, North Carolina) and 100 made-up leads,
each labelled by hand from those rules before any model run: 25 hot, 30 warm, 33 cold, and 12 the screen should
refuse. See [eval/README.md](eval/README.md). The eval scores each lead with the node's own code against the real
API and compares the band with the label.

```bash
npm run build
read -s ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY   # paste the key; it isn't echoed or saved
npm run eval:plan     # the leads, the calls and an upper bound on cost; sends nothing
npm run eval          # scores the leads; writes eval/results/latest.json and latest.md
npm run eval:readme   # copies the numbers into this README
unset ANTHROPIC_API_KEY
```

It refuses to start without the key, prints an upper bound on cost before the first call and refuses if that is
over the budget (default $0.50; with the defaults the plan prints an upper bound of $0.1874), never makes more than
120 calls, scores one lead at a time, and stops at the first answer every call would get, such as a rejected key, so
a run of errors never becomes a result. Cost is worked out from the `usage` each response returns, at the
published [Haiku 5.5 prices](https://platform.claude.com/docs/en/about-claude/pricing) of $0.10 per million input
tokens and $0.50 per million output tokens.

<!-- leadflow:results -->
| Measure | Value |
| ------- | ----- |
| Leads | 100: 88 sent to Claude, 12 refused by the screen |
| Agreement with the hand labels, all leads | 97 of 100 (97.0%) |
| Agreement on the leads Claude scored | 85 of 88 (96.6%) |
| Hot called cold, or cold called hot | 0 |
| Errors (malformed, refused or failed calls) | 0 |
| API calls, retries included | 88 |
| Cost of the run | $0.0201 |
| Cost per scored lead | $0.000228 |
| Cost per 100 leads, refused ones included | $0.0201 |
| Tokens per call, mean | 1,323 in, 191 out (thinking included) |
| Lead in to checked score, median / 95th percentile | 1.8 s / 2.3 s |

| Label ↓ / node → | hot | warm | cold | refused | error |
| ---------------- | --: | ---: | ---: | ------: | ----: |
| hot | 25 | 0 | 0 | 0 | 0 |
| warm | 3 | 27 | 0 | 0 | 0 |
| cold | 0 | 0 | 33 | 0 | 0 |
| refuse | 0 | 0 | 0 | 12 | 0 |

claude-haiku-5-5, effort low, max_tokens 2048, API version 2026-10-21, thresholds 70 and 40, run 2026-12-23T11:53:34.757Z. Cost is the `usage` each response returned, at $0.1 per million input tokens and $0.5 per million output tokens ([pricing](https://platform.claude.com/docs/en/about-claude/pricing), checked 2026-12-20). Time is measured around each call from this machine, so it includes the network. It is the node's part of "time to CRM" only: the HubSpot writes after it were not timed against a real account.
<!-- /leadflow:results -->

**Time to CRM, and what is measured.** The eval times the node's part: from a lead going in to a checked score
coming out, which includes the network round trip to Claude. The HubSpot writes after it are not timed against a
real account. The n8n test runs the whole workflow against fakes, which shows the order of the steps and that
nothing is duplicated, not how fast HubSpot is.

## Build and test

You need Node 24, and Docker for the n8n test.

```bash
nvm use
npm ci --ignore-scripts   # skips isolated-vm's native build, which nothing here uses
npm run lint              # n8n's linter, strict mode
npm run typecheck         # the tests and the eval
npm run build
npm test                  # unit tests and the eval runner against a fake API: no network, no key
npm run test:n8n          # the workflows in n8n 2.49.9 in Docker, against fake Claude, HubSpot and Slack
```

The n8n test packs the package, installs it in a clean n8n container the way n8n installs community nodes, imports
the three workflows, checks n8n has every node type and version they use, runs the setup workflow twice, publishes
the scoring workflow, and posts leads to it: a hot lead twice (one contact, one deal created once and updated once
with its stage unchanged, one link, Slack both times, a draft on the deal), a cold lead (its own deal, no Slack) and
spam (never reaches Claude or HubSpot). CI runs it as a second job.

## What broke

- **`npm create @n8n/node` failed on an Intel Mac.** `n8n-workflow` pulls in `isolated-vm`, which has no prebuilt
  binary for Intel Macs and didn't compile with this machine's Command Line Tools. Nothing here runs it, so installs
  use `--ignore-scripts`, in CI too.
- **The strict linter bans `process`, timers and most imports**, rightly, for code that runs inside n8n Cloud. Tests
  and the eval need all three, so they are `.mts` files: the lint config covers `**/*.ts`, and a second tsconfig
  type-checks the rest.
- **"Mostly links" refused a real enquiry.** The first spam rule refused a message when links were over half its
  characters. A test enquiry with a link to a PDF of their plans and one sentence about it was refused. The rule is
  now three or more links, or a link with fewer than three other words.
- **n8n-workflow's ES module build doesn't load in Node**, because its imports leave off file extensions. vitest uses
  its CommonJS build, the one n8n itself loads.
- **The node's type name depends on where n8n finds it.** Under `~/.n8n/custom`, where `n8n-node dev` links it, it
  is `CUSTOM.leadScore`; under `~/.n8n/nodes/node_modules`, where community installs go, it is
  `n8n-nodes-leadscore.leadScore`. The first try at the Docker test used the custom folder, and n8n refused to
  publish the workflow: "Unrecognized node type". The test now installs it like a community package.
- **Mounting the package into `~/.n8n/nodes/node_modules` crashed n8n at start**: Docker created the folders as
  root, and n8n got `EACCES` writing `~/.n8n/nodes/package.json`. The test copies the package in instead.
- **`/healthz` says yes before n8n has migrated its database.** A CLI import run then failed with
  `SQLITE_ERROR: duplicate column name: source`. The test waits for `/healthz/readiness`.
- **`n8n execute` beside a running n8n** failed because both wanted task broker port 5679. CLI runs get their own.
- **Prettier reformatted the eval rules** into Markdown lists, so they no longer matched the rules the workflow ships;
  a test that keeps the two equal caught it.
- **`$0.000195` printed as `$0.00019`.** `toFixed(5)` rounds the binary value of 0.000195 down. Costs under a cent
  now show three significant figures, and a test pins it.

## Not done, and not claimed

- **Not on npm yet, and not verified by n8n.** `.github/workflows/publish.yml` publishes with provenance when a
  version tag is pushed, as n8n requires since 1 May 2026. After that: `npx @n8n/scan-community-package
  n8n-nodes-leadscore`, then submit it in the [n8n Creator Portal](https://creators.n8n.io/). n8n says review takes
  up to four weeks.
- **Not run against a real HubSpot account.** Every HubSpot call follows the 2026-09 API reference and passes against
  the fake, which is strict about duplicates and unknown properties. The first things to check with a test account
  are the association path, which uses the object type ids `0-3` and `0-1`, and the default deal stage
  `appointmentscheduled`.
- **Not a CRM, and it sends nothing to the lead.** HubSpot keeps the data; replies are drafts.
- **English only, one provider.** The prompts, the eval and the spam phrases are English; the model is Claude.

## Licence

MIT
