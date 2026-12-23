# Changelog

## 0.1.0 (not released yet)

- `LeadScore` node with two operations: **Score** (a checked score, band, reasons and missing information, with
  empty and spam enquiries refused before any call) and **Draft Reply** (a first email for a person to send).
- The **Leadflow Anthropic API** credential: the key as a bearer token, and a base URL for gateways.
- Workflows: score leads (form → HubSpot without duplicates → Slack for hot leads → a draft on the deal),
  enquiries by email, and a one-off HubSpot setup.
- An eval: a made-up business's rules, 100 hand-labelled leads, and a runner with a key check, a call cap, an
  upper bound on cost before the first call, and a stop at the first answer every call would get.
