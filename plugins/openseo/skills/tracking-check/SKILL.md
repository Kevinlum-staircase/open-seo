---
name: tracking-check
description: "Check that tracking is set up properly: Google Tag Manager, GA4 key events and which pages are missing tracking, so enquiries are actually being counted."
---

# OpenSEO Tracking Check

## Goal

Answer one question: "Are our enquiries being counted, and if not, what is stopping it?" Lead with gaps that hide enquiries, then coverage gaps, then tidy-ups. This skill only reads. It never changes Tag Manager or Google Analytics; it gives the person numbered steps to do themselves.

The reader is a non-technical marketing lead. Write in plain English with New Zealand spelling (organisation, optimise, prioritise), and explain each term the first time it appears (for example, "key event: an action in Google Analytics 4 that you have told it counts as a goal, such as a form submission; it used to be called a conversion").

## Required inputs

- `projectId`
- Nothing else. The Tag Manager container is remembered in project context once chosen.

## OpenSEO MCP tools

- `get_project_context` (free): the saved `tracking-setup` section (the chosen Tag Manager container), plus key pages and the research log.
- `get_google_analytics_measurement_health` (free): the GA4 property's web streams (measurement IDs), enhanced measurement, and which key events exist.
- `get_google_analytics_key_events` (free): key event counts, by event and then by organic landing page (`breakdown: "event_and_landing_page"`).
- `list_tag_manager_containers` and `set_tag_manager_container` (free): find and remember the container.
- `get_tag_manager_setup` (free): the live published container: tags, triggers and checks.
- `list_site_audits` and `get_audit_issues` (free): the latest site audit's `tracking-missing`, `tracking-partial` and `tracking-not-detected` issues.
- `list_reports` and `save_report`: through the `seo-report` skill.

## Workflow

### 1. Check the setup

1. Call `get_project_context`. Look for a custom section `tracking-setup` with a `- gtm:` line.
2. Call `get_google_analytics_measurement_health`. If Google Analytics is not connected, say so and stop: nothing else here can be checked without it. Point the person to Settings, then Integrations.
3. Read the latest audit's tracking issues first, so you know which tracking IDs the site really loads before you look at containers. Call `list_site_audits`, then `get_audit_issues` for the latest completed audit with `issueType: "tracking-missing"`, then `"tracking-partial"`, then `"tracking-not-detected"`. The site's own Tag Manager ID (`GTM-XXXX`) appears in the `expected` values of `tracking-missing` issues. If there is no audit, offer to run one with `run_site_audit` and carry on without it.
4. If there is no `- gtm:` line, call `list_tag_manager_containers`.
   - If it says to reconnect Google Analytics to allow Tag Manager, carry on without Tag Manager and say so in the report's data gaps. Give the person the step: Settings, then Integrations, reconnect Google Analytics and tick the Tag Manager permission.
   - If it returns no containers, say that the connected Google account has no Tag Manager containers. The site may send data to Google Analytics directly (for example through Wix's built-in integration). Carry on with the Google Analytics and audit checks, and say in the report's data gaps that the Tag Manager checks were skipped.
   - If one container's public ID matches the site's Tag Manager ID from the audit, propose it. If nothing matches, or the audit gave no ID, and there is more than one container, ask the person which one the site uses. Only call `set_tag_manager_container` after they confirm.

### 2. Gather the evidence

1. `get_tag_manager_setup`, if a container is chosen and the permission is there.
2. `get_google_analytics_key_events` with `breakdown: "event"` for the last 28 days, then again with `breakdown: "event_and_landing_page"` if any key events have counts. Use `channel: "all"` as well if organic counts are very low, so a quiet organic channel is not mistaken for broken tracking.

### 3. Work out the gaps

Order them like this and skip any with nothing in it.

1. **Enquiries not counted (fix first).**
   - No key events at all, or only a default one that never fires (for example Wix's `purchase`).
   - Tag Manager has no form-submission or thank-you trigger, or the conversion tags are paused.
   - The GA4 tag in Tag Manager sends to a measurement ID that is not a web stream of the connected property.
   - There is no published version of the container, or workspace changes are not published yet.
2. **Coverage gaps.** Pages the audit found without the site's usual tracking IDs (an ID counts as the site's own only when at least half the crawled pages load it). Group them (for example, "all pages under /blog", "the 4 landing pages") instead of listing every URL, and name the missing ID. If the audit says an ID was found on only some pages (`tracking-partial`), mention it in one line with how many pages load it, and say that may be intended (a campaign pixel on one landing page) or a gap. If the audit says no tracking was detected anywhere, explain that website builders such as Wix can add analytics in a way a crawl cannot see, and that cookie consent can hide it; treat it as unconfirmed, not as proof that tracking is missing.
3. **Tidy-ups.** Paused tags, tags with no trigger, tags that look like leftovers.

### 4. Write the steps

For each gap, give numbered steps the person can follow, with the exact place to click. Examples:

- Mark an event as a key event: Google Analytics, Admin, Events, then switch on "Mark as key event" for `form_submit` (or the event the site really sends).
- Publish pending Tag Manager changes: Tag Manager, Submit, then Publish.
- Find the measurement ID: Google Analytics, Admin, Data streams, then the web stream.

Say who is best placed to do it (the person, their web developer, or the website platform's support) when it is not obvious. If you are unsure whether an event name exists on their site, say so rather than guess.

## Deliver as a report

Deliver through the `seo-report` skill, saving with `skill: "tracking-check"`. If that skill is not available, say so and stop before writing HTML. Title: `Tracking Check — <MMM D, YYYY>`, following the `seo-report` title rules.

Report sections, in this order, each omitted if empty:

1. **Verdict.** A bullet list, one fact per line: whether enquiries are being counted, how many key events fired in 28 days, whether Tag Manager and Google Analytics agree, and how many pages lack tracking.
2. **Enquiries not counted.** The first group of gaps, with steps.
3. **Coverage gaps.** With steps.
4. **Tidy-ups.**
5. **What Tag Manager does.** A short plain-English table: each tag, what it is for, active or paused, and what makes it fire.
6. **Data gaps.** Anything not checked and why: Tag Manager permission missing, no Tag Manager containers on the account, no audit, tracking that a crawl cannot see, server-side tagging and tags that only fire after a click (neither can be confirmed from a crawl).
7. **How this report was made.** Open with one plain sentence naming the "Staircase Tracking Check skill", the agent that ran it and the date, with no link. Then which tools reported what, and what you judged yourself (for example, grouping pages or deciding a trigger is a thank-you page).

## After the report

- Chat reply: at most three short bullets (the verdict, the most important thing to fix, anything the person must do), then `Read the full report: <url>` on its own line.
- Append a research log entry: `{ appendResearchLog: { summary: "Tracking check: <N> key events in 28 days, <N> gaps that hide enquiries, <N> pages missing tracking" } }`.

## Guardrails

- Read only. Never claim to have changed anything in Tag Manager or Google Analytics.
- Tag types are recognised from each tag's settings, so a custom template can show as "other". Say "looks like" when you are judging a tag's purpose from its name.
- A missing ID in the crawl is a sign, not proof: tracking can load after consent or through the site builder.
- Zero key events can mean tracking is broken, or that nothing has been marked as a key event, or that nobody enquired. Say which you can and cannot tell.
- Do not promise results. Say what the fix lets them measure, not what it will produce.
- Don't repeat a tool call with the same inputs to refresh numbers.
