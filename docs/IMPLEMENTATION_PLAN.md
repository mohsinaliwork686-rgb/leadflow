# Implementation plan — leadflow

> Written before any code. Three days of work, Monday 21 to Wednesday 23 December 2026. Notes on what changed and
> why are added at the end of each day, in section 13.

## 1. Problem

A small business gets enquiries from its website form and its inbox. Some are worth a call today, most can wait, a
few are spam. Someone reads each one, decides, types the person into the CRM, and maybe tells the team. It is slow,
it is done differently by each person, and the good leads wait in the same queue as the bad ones.

`leadflow` does the sorting inside n8n, the automation tool many of these businesses already run:

- **An n8n community node, `LeadScore`.** It takes a lead and the business's own rules in plain English ("budget
  over $15,000, in our area, wants it within three months"), asks Claude for a score with reasons and the
  information that's missing, checks the answer against a schema, and returns it. It refuses empty and spam
  enquiries itself, with a clear output, instead of paying for a model call to say so.
- **Ready-made workflows.** Website form or email in → score → create or update the contact and the deal in
  HubSpot → a Slack message for hot leads → a draft follow-up email saved on the deal, for a person to send.
- **A test set and an eval.** About 100 made-up leads, each labelled by applying the rules, and a script that
  measures how often the node agrees, what each lead costs, and how long scoring takes.

## 2. Non-goals

- **Not a CRM.** HubSpot keeps the data; leadflow only writes to it.
- **Nothing is sent to the lead.** The follow-up is a draft on the deal. A person reads it, edits it and sends it.
- **Not a replacement for judgement.** It sorts and explains. The reasons are there so a person can disagree.
- **One model provider.** Claude through the Messages API. No OpenAI or local models.
- **English enquiries.** The prompt and the eval are in English.
- **No attachments, no web lookups.** The node scores what the enquiry says, nothing else.
- **Not published yet.** Publishing to npm and asking n8n to verify the node are manual steps for later (section 4.4).
- **Nothing real in the data.** Every lead is invented, with `example.com`-style addresses and 555-01xx phone numbers.

## 3. What a user does

1. In n8n: Settings → Community nodes → install `n8n-nodes-leadscore`.
2. Create a "Leadflow Anthropic API" credential with their Claude API key.
3. Import `workflows/leadflow-score-leads.json`, fill in the Settings node (their rules, thresholds, HubSpot stage,
   Slack webhook), pick their HubSpot credential, and publish it.
4. Point the website form at the workflow's webhook. Optionally import the email workflow, which forwards each new
   email to the same webhook.
5. Run `workflows/leadflow-hubspot-setup.json` once, to create the deal properties leadflow writes.

The node can also be used on its own in any workflow: lead in, `leadScore` out.

## 4. Decisions, with sources

### 4.1 n8n's rules for community nodes (checked 20 December 2026)

From [Submit community nodes](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/) and the
[verification guidelines](https://docs.n8n.io/integrations/creating-nodes/build/reference/verification-guidelines/):

- The package name starts with `n8n-nodes-`, `package.json` has the keyword `n8n-community-node-package`, and lists
  its nodes and credentials under an `n8n` attribute.
- **Verified nodes can't have runtime dependencies.** So no Anthropic SDK and no schema library: the node calls the
  API through n8n's own `this.helpers.httpRequestWithAuthentication` with its own credential type, and the answer is
  checked by a small validator written here. The only runtime import is `n8n-workflow`, a peer dependency n8n
  provides.
- Verified nodes must not read environment variables or files; everything comes in through node parameters and the
  credential. MIT licence, English only, one third-party service per package (this one: Anthropic).
- n8n asks verified authors to start from its `n8n-node` tool. The package follows the shape `npm create @n8n/node`
  generates (the [n8n-nodes-starter](https://github.com/n8n-io/n8n-nodes-starter) is its committed output):
  `"strict": true` in the `n8n` section, the default `eslint.config.mjs` unchanged, `n8n-node build` and
  `n8n-node lint`. With strict mode on, the linter applies n8n Cloud's rules too: no `process`, no `setTimeout`, no
  imports except `n8n-workflow` and a short allow-list, no `dependencies`, no hand-made auth headers.
- Since 1 May 2026, nodes submitted for verification must be published from GitHub Actions with npm provenance, and
  `npx @n8n/scan-community-package n8n-nodes-PACKAGE` must pass on the published package. Submission is through the
  n8n Creator Portal; review takes up to four weeks.

The linter's Cloud rules are for code that runs inside n8n. Tests, the eval and scripts never ship (the package
publishes only `dist`), and they need `process`, `node:http` and timers, so they are `.mts` files: the strict lint
config covers `**/*.ts`, and a second `tsconfig.dev.json` type-checks the `.mts` files instead.

### 4.2 The CRM: HubSpot

HubSpot's free CRM, through a free developer account's test account. It is the CRM small-business automation jobs ask
for most, it has a free tier with an API, and its API has what "no duplicates" needs:

- **Contacts** are written with batch upsert keyed on `email`
  ([upsert contacts](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/batch/upsert-contacts)),
  so a second enquiry from the same address updates the contact.
- **Deals** get a custom property, `leadflow_key`, with `hasUniqueValue: true`
  ([properties API](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/create-property)). The
  workflow reads the deal by that property (`GET .../0-3/{key}?idProperty=leadflow_key`), then updates it, or creates
  it if there is none. A read by unique property is exact, unlike search, which HubSpot indexes a little later. If two
  enquiries race, the unique property makes the second create fail instead of making a second deal.
- The deal is linked to the contact with the default association, which is safe to repeat
  ([associate records](https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/update-association)).
- Paths use HubSpot's dated API version `2026-09`. Access is a service key with contacts and deals scopes
  ([service keys](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys)),
  stored in n8n's built-in "HubSpot App Token" credential.

Considered: Pipedrive has no free plan; Zoho's free plan needs OAuth for everything; Attio and Twenty are good APIs
but much rarer in the jobs this is aimed at. None is clearly better for this, so HubSpot.

### 4.3 The Claude request (checked against the docs on 20 December 2026)

- `POST https://api.anthropic.com/v1/messages` with `anthropic-version: 2026-10-21`, the latest version
  ([API versions](https://platform.claude.com/docs/en/api/versioning)).
- The key goes in `Authorization: Bearer <key>`. The docs now call `x-api-key` the legacy header and say to send only
  one ([API keys](https://platform.claude.com/docs/en/manage-claude/api-keys)).
- Model `claude-haiku-5-5` ([models overview](https://platform.claude.com/docs/en/about-claude/models/overview)).
- Structured output with `output_config.format = { type: "json_schema", schema }`; the JSON comes back in a text
  block, and is parsed only when `stop_reason` is `end_turn`
  ([structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)). The schema
  can't say "0 to 100" (`minimum` and `maximum` aren't supported,
  [schema rules](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules)), so the
  range, the lengths and everything else are checked again in code. A malformed answer is an error, never a score.
- No `temperature`: on API version `2026-10-21` it returns a 400. Haiku 5.5 thinks by default, and thinking counts
  toward `max_tokens`, so the default cap is 2,048 tokens for a short answer, and effort is `low` (an option).
  Content blocks are read by type, not position, because thinking blocks can come first.
- Price: $0.10 per million input tokens and $0.50 per million output tokens for prompts under 100,000 tokens
  ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)). The eval computes cost from the `usage`
  each response returns.

### 4.4 Package name

`n8n-nodes-leadscore`: `npm view n8n-nodes-leadscore` returned 404 on 20 December 2026, so it's free. The GitHub repo
is `leadflow`; `package.json` points at it, as n8n's checks require. Publishing to npm (from the included GitHub
Actions workflow, with provenance) and submitting to the Creator Portal are later, manual steps.

### 4.5 Other decisions

- **Node 24** (`.nvmrc`). n8n itself needs Node 24 and the starter needs 22 or later.
- **Install with `npm ci --ignore-scripts`, here and in CI.** `n8n-workflow` pulls in `isolated-vm` for n8n's
  expression runtime. It has no prebuilt binary for Intel Macs and doesn't compile with older Command Line Tools.
  Nothing in this package, its build or its tests runs it, so its native build is skipped everywhere, the same way.
- **The node's logic is plain TypeScript in `nodes/LeadScore/lib/`,** with no n8n imports. The node wraps it; the
  eval and the tests call it directly, with a fake or `fetch` in place of n8n's request helper.
- **The band comes from the business's thresholds, not the model.** Claude returns a score; the node turns it into
  hot, warm or cold with the thresholds from the node's settings (70 and 40 by default).
- **Tests never call Claude or HubSpot.** Unit tests use a fake request function; the n8n test runs real n8n in
  Docker against small fake Anthropic, HubSpot and Slack servers.

## 5. Parts

| Part | Job |
|------|-----|
| `credentials/LeadflowAnthropicApi.credentials.ts` | The Claude API key and base URL, stored by n8n; adds the auth header |
| `nodes/LeadScore/LeadScore.node.ts` | The node: settings, items in and out, errors in n8n's terms |
| `nodes/LeadScore/lib/` | Lead fields, the spam and empty screen, the prompt and request, checking the answer |
| `workflows/` | The ready-to-import workflows |
| `eval/` | The rules, the labelled leads, and the agreement, cost and time measurement |
| `test/` | vitest: unit tests, fakes, and the n8n-in-Docker test |

## 6. The node

**Resource "Lead", two operations.**

- **Score.** Lead fields (name, email, company, phone, message, source, and an optional honeypot field), the
  business's rules, and the two thresholds. Options: model, effort, max tokens, timeout, extra spam phrases.
  Output: the item's own fields plus `leadScore`:

  ```json
  { "status": "scored", "score": 82, "band": "hot",
    "reasons": ["Budget of $28,000 is over the $15,000 line", "..."],
    "missingInfo": ["Whether they own the property"],
    "model": "claude-haiku-5-5", "usage": { "inputTokens": 912, "outputTokens": 140 }, "durationMs": 2310 }
  ```

  or, with no model call:

  ```json
  { "status": "refused", "refusal": { "code": "spam", "detail": "The hidden form field was filled in" } }
  ```

- **Draft Reply.** The same lead fields, the business's name, who signs it, and the reasons and missing
  information from Score. Output `leadReply: { subject, body }`: a short reply that thanks them, answers nothing
  it doesn't know, and asks for what's missing. Never sent.

**Refusals, before any model call.** `empty` (no words), `too_short` (fewer than three words), `too_long` (over
8,000 characters), `spam` (honeypot filled, mostly links, or a known spam phrase; the business can add phrases).
Each refusal says which rule fired, so a person can check it.

**Checking the answer.** HTTP errors become `NodeApiError` with the status. `stop_reason` other than `end_turn`
(a refusal, or the token cap) is a clear error. The text must be JSON with exactly the fields asked for: a whole
number score from 0 to 100, one to five non-empty reasons, up to five missing items. Anything else fails with what
was wrong and the start of the answer, and "Continue On Fail" turns that into an error item instead.

## 7. The workflows

- **`leadflow-score-leads.json`**: Webhook (`POST /webhook/leadflow/lead`, answers at once) → Settings → Score →
  refused leads stop → HubSpot: upsert contact by email → read deal by `leadflow_key` → update it, or create it at
  the stage from Settings → link deal and contact → hot and a Slack webhook set? Slack message → Draft Reply → save
  the draft on the deal.
- **`leadflow-email-inbox.json`**: Email Trigger (IMAP) → map sender, subject and text to lead fields → POST to the
  scoring workflow's webhook. One scoring chain, two ways in.
- **`leadflow-hubspot-setup.json`**: run once; creates `leadflow_key` (unique), score, band, reasons, missing
  information and draft as deal properties.

HubSpot calls use the HTTP Request node with the HubSpot App Token credential, so the base URL can come from the
Settings node, and the n8n test can point it at a fake.

## 8. The eval

- `eval/rules.md`: the rules of a made-up business (garden rooms and offices, around Asheville, North Carolina).
- `eval/leads.jsonl`: about 100 made-up leads, each with a label (`hot`, `warm`, `cold`, or `refuse` for empty and
  spam) and a one-line reason, written before any model run.
- `eval/run.mts`: refuses to start without `ANTHROPIC_API_KEY`; a hard cap on calls (default 120, never more than
  200) and on `max_tokens`; prints the most it can cost before the first call and stops if that is over the budget
  (default $0.50). It scores each lead with the node's own code from `dist/`, and writes
  `eval/results/latest.json` and `eval/results/latest.md`.
- Measured: agreement with the labels (overall, and on the leads that reached Claude), the confusion matrix, cost
  per lead from the returned `usage` and the published prices, and the time from lead in to checked score (median
  and 95th percentile).
- **Time to CRM is only partly measured, and the README says so.** The eval times the node's part (prompt, Claude,
  checking). The HubSpot writes after it need a real account; they are not timed against one. The n8n test runs the
  whole workflow against fakes, which proves the order and the no-duplicates logic, not real-world speed.
- `eval/fill-readme.mts` writes the numbers into the README between markers. Until the eval runs, the README says
  it hasn't been run, with no numbers.

## 9. Test plan

Unit (vitest, no network, no Docker):

- Screening: blank, whitespace, two words, honeypot, link farms and spam phrases are refused; real enquiries that
  mention a link, a price or "SEO" in passing are not.
- The request: URL, `anthropic-version`, model, `max_tokens`, `output_config.format` with the schema, no
  `temperature`, the lead inside its own tags. The credential adds `Authorization: Bearer`.
- The answer: valid JSON scores; each kind of malformed answer (not JSON, missing field, extra field, score 140 or
  71.5, empty reasons, wrong types, no text block, `stop_reason` `max_tokens` or `refusal`) is a clear error.
- The node: refused leads produce a refusal and never call the request helper; a scored lead calls it once with the
  credential name; bands follow the thresholds; errors respect Continue On Fail; paired items are kept.
- Draft Reply: request and answer checks, as for Score.
- The fake HubSpot behaves as HubSpot documents: upsert by email doesn't duplicate, a second create with the same
  unique value fails.
- The workflows: valid JSON, every connection points at a node, HubSpot writes are upserts or keyed reads, no
  secrets, Settings has every field the expressions use.
- The labelled leads: unique ids, valid labels, only reserved example domains and 555-01xx numbers.
- The eval: refuses without a key, refuses over budget, agreement and cost arithmetic on recorded results.

n8n in Docker (`npm run test:n8n`, run by CI and by the day scripts when Docker is up):

- The three workflows import into a clean n8n 2.49.9 with `n8n import:workflow`, and n8n knows every node type and
  version they use, the LeadScore node included.
- The scoring workflow, published and run twice with the same lead against fake Anthropic, HubSpot and Slack:
  one contact, one deal (updated the second time), one link, a Slack message for the hot lead, a draft on the deal.

## 10. CI

GitHub Actions on push and pull request: `npm ci`, `n8n-node lint`, the type check for tests and scripts, `n8n-node
build`, vitest; then a second job that builds and runs the n8n-in-Docker test. A publish workflow (tags only,
provenance) is added for the later npm release; nothing triggers it until a version tag is pushed.

## 11. Dependencies

All development only: `@n8n/node-cli` (build and lint), `n8n-workflow` (types; n8n provides it at runtime, so it is a
peer dependency), `typescript`, `eslint`, `prettier`, `release-it` (used by `n8n-node release`), `vitest`,
`@types/node`. The package has no `dependencies`.

## 12. Build order

**Day 1 (Monday) — the node.** This plan, the package skeleton, the credential, the lead fields and the screen, the
prompt and request, the answer checks, the node's Score operation, the unit tests, CI, a README stub.

**Day 2 (Tuesday) — the workflows.** Draft Reply, a fake HubSpot, the three workflows, the static workflow checks,
the n8n-in-Docker test and its CI job, the rules and the labelled leads.

**Day 3 (Wednesday) — the numbers and the docs.** The eval runner and its report, filling the README from it, the
publish workflow, the README (setup, what broke, results or "not run yet"), and a last pass.

## 13. What changed and why

**Day 1.**

- **"Mostly links" was the wrong spam rule.** The first version refused a message when links made up over half its
  non-space characters. A test enquiry with one link to a PDF of their plans and a sentence about it (41 of 74
  characters) was refused. The rule is now: three or more links, or a link with fewer than three other words. That
  enquiry gets through.
- **Tests load n8n-workflow's CommonJS build.** Its ES module build imports files without extensions, which Node's
  loader can't resolve, so vitest points `n8n-workflow` at `dist/cjs`, the same build n8n itself `require`s.
- **Settings are checked before anything else.** Thresholds must be whole numbers from 0 to 100 with warm below hot,
  rules can't be blank, and max tokens must be 256 to 16,000. A bad setting fails before the screen or any call, so
  a misconfigured node can't spend money.
- **The node type depends on where n8n finds the package (checked ahead of day 2).** A short trial in Docker with
  n8n 2.49.9 and the packed package: installed under `~/.n8n/nodes/node_modules`, where Settings → Community nodes
  puts it, the type is `n8n-nodes-leadscore.leadScore`; under `~/.n8n/custom`, where `n8n-node dev` links it, it is
  `CUSTOM.leadScore`. The workflows use the first. n8n writes a `package.json` into `~/.n8n/nodes` at start, so the
  day 2 test copies the package into the container instead of mounting it read-only. In that trial a published
  workflow ran the node against a fake Messages API: it sent `Authorization: Bearer` and `anthropic-version:
  2026-10-21`, and passed the checked score to the next node.
- 80 unit tests in four files: the screen 22, the answer 24, scoring 22, the node and credential 12.

**Day 2.**

- **Draft Reply gets the missing information, not the reasons.** The plan passed both. The reasons are the
  business's view of the lead ("budget under the $15,000 line"), and a reply built on them can tell a stranger they
  were judged. The reply asks for what's missing and uses only the business details it's given. It refuses only an
  empty enquiry; spam is Score's job.
- **Deals are read, then updated or created, not upserted.** HubSpot has a deal batch upsert by unique property
  (`POST /crm/objects/2026-09/0-3/batch/upsert`), which would be one call. But a new deal needs a stage, so an upsert
  would set the stage on every repeat enquiry and move a deal a salesperson had moved on back to the first stage. The
  update leaves the stage alone, and the static test checks it. The key is the lead's email, so a second enquiry
  from the same address updates the same deal. Leads with no email stop before HubSpot, with refused ones.
- **The fake HubSpot is strict on purpose.** It rejects unknown properties, keeps unique properties unique (a second
  create fails), and refuses a plain contact create for a known email, so a workflow that duplicates fails the test
  instead of passing it. Because of that, the n8n test has to run the setup workflow first, which it does, twice, to
  show a second run changes nothing.
- **Two things about running n8n's CLI next to a running n8n.** `/healthz` answers while n8n is still migrating its
  database, and an `import:credentials` run then failed with `SQLITE_ERROR: duplicate column name: source`; the test
  waits for `/healthz/readiness` instead. And `n8n execute` starts its own task broker on port 5679, which the
  running n8n already holds, so CLI commands get `N8N_RUNNERS_BROKER_PORT=5690`.
- **What the n8n test shows.** In n8n 2.49.9 with the packed package installed, all three workflows import and use
  only node types and versions that n8n has; the setup workflow creates the six properties; the scoring workflow
  publishes; an empty lead stops before Claude and HubSpot; a hot lead sent twice leaves one contact, one deal
  (created once, updated once, stage unchanged), one link, a Slack message each time and a draft on the deal; a
  cold lead gets its own deal and no Slack message; a spam lead reaches neither Claude nor HubSpot. It took 76
  seconds on this Intel Mac with the image already pulled. It runs against fakes, so it proves the order and the
  no-duplicates logic, not HubSpot's real behaviour or speed. The calls haven't been made against a real HubSpot
  account yet; the association path uses the object type ids (`0-3`, `0-1`), which the docs allow but which is the
  first thing to check with a test account.
- **The rules gained blank lines.** Prettier formatted `eval/rules.md` into proper Markdown lists; the workflow ships
  the same text, and a test keeps them equal.
- 127 unit tests in eight files (the screen 22, the answer 24, scoring 22, the node and credential 15, replies 18,
  the fake HubSpot 6, the workflows 16, the leads 4) and 5 n8n tests.

**Day 3.**

- **The eval pays for answers the node rejects, so it counts them.** `scoreLead` throws on a malformed answer and
  returns no usage, so the runner wraps the request function and adds up the `usage` of every response that comes
  back, retries included. Cost per lead comes from that, not from the node's output.
- **The upper bound on cost is computed, not guessed.** A token is at least one byte, so the prompt's UTF-8 bytes
  bound its tokens; 2,000 tokens per call are allowed for what the API adds around it (the schema, the message
  framing), which is an allowance, not a proof; output can't pass `max_tokens`. Every lead that reaches Claude may
  be retried once, up to the cap of 120 calls. With the defaults the plan prints $0.1874, under the $0.50 budget.
  The runner also checks before each lead that what's left of the budget covers two more calls.
- **Draft replies aren't evaluated.** There are no labels for a good reply, so the eval measures scoring only.
- **The eval was not run here.** It needs a Claude API key, which this build never had. `day3.sh` runs it only if
  `ANTHROPIC_API_KEY` is already exported, and fills the README from `eval/results/latest.json`. Until then the
  README says it hasn't been run and shows no numbers. The runner itself is tested offline against the fake API:
  no key means nothing is sent, an over-budget bound means nothing is sent, a full run makes exactly 88 calls and
  writes results whose totals add up, and a rejected key stops the run after one call.
- **A wrong key would have made a result out of errors.** Writing the day scripts showed it: with a key the API
  rejects, every lead ended in an error, the run still finished, and `npm run eval:readme` would have copied 88
  errors into the README as the result. The runner now stops at the first answer every call would get (HTTP 400,
  401, 403 or 404), marks the run as stopped early and exits 1, and the README is never filled from such a run.
- **The README test would have failed CI on the commit with the numbers.** A dry run of `day3.sh` against the fake
  API filled the README and then ran the tests: the marker test expected filling to make the README longer, which
  is only true before the first fill. It now checks the results table and that a second fill changes nothing, which
  holds before and after.
- **Small costs printed wrong.** `(0.000195).toFixed(5)` is `0.00019`; costs under a cent now use three
  significant figures.
- **The publish workflow builds before testing**, because the eval runner's test uses the built code; the starter's
  version has no test step.
- **The package lost its build cache.** `npm pack` included `dist/tsconfig.tsbuildinfo` (104,504 bytes); `files` now
  leaves it out, and the dry run lists 37 files, 22,158 bytes packed.
- 139 unit tests in nine files (the eval 12 of them) and the same 5 n8n tests.

**Definition of done, checked.** The node scores and drafts, refuses empty and spam enquiries without a model call,
and fails clearly on malformed answers; the credential sends the key as a bearer token; the three workflows import
into a clean n8n and the scoring one runs end to end against fakes without duplicates; CI lints, type-checks,
builds, runs the unit tests and runs the n8n test; the eval refuses without a key, bounds its cost before the first
call, stops on a rejected key and fills the README when it has run. Not done: a run against real HubSpot, the eval's numbers, publishing to
npm and n8n's verification.
