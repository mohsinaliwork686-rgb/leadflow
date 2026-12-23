# Eval results

**Result:** on 100 hand-labelled leads, claude-haiku-5-5 (effort low) agreed with the label on 97 (97.0%); on the 88 it scored, 85 (96.6%). 0 hot leads were called cold or the other way round. Cost $0.000228 per scored lead; median 1.8 s from lead to checked score. Measured 2026-12-23.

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

## Leads where the node and the label differ

| Lead | Label | Node | Score | First reason or error |
| ---- | ----- | ---- | ----: | ---- |
| L029 | warm | hot | 72 | In our area: the enquiry names Asheville, which we cover. |
| L033 | warm | hot | 70 | Area rule met: the enquiry names Fairview, a town the business covers. |
| L035 | warm | hot | 75 | In our area: the enquiry names Black Mountain, a town we cover. |
