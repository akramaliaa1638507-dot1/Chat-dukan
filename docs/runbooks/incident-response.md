# Incident response (phase 155)

Written, not tried. Source: docs/03 section 10 item 8. At the start the only person paged is the owner.

## Severity
| Level | Meaning | Examples | Target |
| --- | --- | --- | --- |
| S1 | Data exposed, money wrong, or everything down | a shop saw another shop's data; refunds or payments changed wrongly; the API is down for all | start within 15 minutes, any hour |
| S2 | One important part is down | WhatsApp events refused, queue stuck, AI provider down, a country blocked | start within 1 hour |
| S3 | One shop or a small thing | one shop cannot connect WhatsApp, one job dead | next working day |

## First 15 minutes
1. Write down the time you noticed and what you saw (a plain note; do not rely on memory).
2. Decide the severity. When unsure, take the higher one.
3. **Contain before you fix:** the safest quick switches are the AI emergency setting (`AI_DISABLED_SCOPES`, runbook 6), the feature flags (`/admin/flags`, phase 149), stopping the worker, or taking one route down by rolling back the last deploy. Do not delete anything and do not edit data by hand yet.
4. Keep the evidence: copy the log lines and the SQL results with times before restarting anything.
5. Open the runbook that matches. If none matches, stay at containment and write what you learn.

## Talking
Merchants: one short message in plain words: what is affected, what is not, what we are doing, when the next update comes. No guesses about the cause. Update at the time you promised even when there is no news.
A possible personal-data exposure has legal deadlines in some countries: see docs/03 section 8 and the privacy notes before you promise anything to a merchant or a regulator.

## After (within a week)
Write a short review: timeline, cause, what limited the damage, what made it worse, and the changes to make (a test, an alert, a runbook fix). Put the findings in the brief and fix the runbook that failed you.

## Gaps
Nobody is on call except the owner; there is no status page, no alert wiring yet (the alert list of docs/03 section 9 is design), and no message templates beyond the rule above.
