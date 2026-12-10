# Tracking check (Google Tag Manager, GA4 setup and tracking coverage)

## Status

Proposed, December 2026. Custom feature for the Staircase fork of OpenSEO.

## Why

When GA4 was connected for Staircase (4 Dec 2026), it showed 1,175 organic sessions in four weeks but **zero key events**: the only key event is Wix's default `purchase`, which never fires. So nobody can see which pages or keywords produce enquiries. Tracking also tends to break quietly during platform moves (Go Shortstay goes to WordPress in December; staircase.co.nz and the PM sites later), and nobody notices until the data is gone.

We want OpenSEO to answer, without anyone logging into three Google tools:

1. Is tracking installed on every page, with the right IDs?
2. What does our Tag Manager container actually do (tags, triggers, paused tags), and does its GA4 tag send to the GA4 property this project reads?
3. Are enquiries (form submissions, bookings, calls, calculator use) counted as key events, and which pages produce them?

## What it does

### 1. Tag Manager, read-only

- Google Tag Manager rides on the existing **Google Analytics connection**: add the read-only Tag Manager permission (`https://www.googleapis.com/auth/tagmanager.readonly`) to the GA4 connection's requested permissions, as an optional extra. GA4 keeps working without it; Tag Manager tools say "reconnect Google Analytics to allow Tag Manager" when it's missing. One reconnect, no new connection type, no new database table.
- The chosen container for a project is saved in Project Context as a custom section `tracking-setup` with a line `- gtm: accounts/{accountId}/containers/{containerId}` (same "one line per setting" convention as `deliberately-noindexed`). No migration.
- MCP tools (free):
  - `list_tag_manager_containers`: containers visible to the connected Google account, with their public IDs (`GTM-XXXX`) and which one the project uses.
  - `set_tag_manager_container`: saves the choice to Project Context.
  - `get_tag_manager_setup`: the **live published** container version: tags (type, name, paused or active, firing triggers), triggers (type, conditions in plain English), and checks:
    - a GA4 tag exists and its measurement ID matches a web stream of the project's GA4 property (from the existing measurement health tool);
    - conversion tags present (Google Ads conversion, Meta pixel, LinkedIn, etc.);
    - paused tags, tags with no trigger, and form-submission or thank-you-page triggers;
    - unpublished changes in the workspace (a draft newer than the live version).

### 2. Tracking coverage in the site audit (no Google connection needed)

During the crawl, record the tracking IDs each HTML page loads: GTM container IDs (`GTM-`), GA4 measurement IDs (`G-`), Google Ads IDs (`AW-`), and Meta pixel IDs, found in the page's HTML and script URLs. At finalize, the most common ID of each kind is treated as the site's expected ID, and pages missing it get a new audit issue, **`tracking-missing`** (warning), with the IDs the page does and doesn't have. If no page has any tracking ID, one site-level note says tracking couldn't be detected (some builders, including Wix, inject analytics in ways that may not show in the HTML; see Limits).

Store the per-page IDs with the content library page files (`content/{pageId}.json`) so no new table is needed; the issue uses the existing audit issues table.

### 3. Tracking health report (skill)

A `tracking-check` skill that combines: GA4 measurement health (streams, key events), `get_tag_manager_setup`, the audit's `tracking-missing` issues, and GA4 key events by landing page. It leads with gaps that hide enquiries (no key events, form submissions not marked, conversion tags paused), then coverage gaps, then tidy-ups. It saves an OpenSEO report like the other skills. It never changes Tag Manager or GA4; it gives numbered steps for the person to do (and, where useful, the exact GA4 Admin path, e.g. Admin, then Events, then mark `form_submit` as a key event).

## Where the code goes

- `src/server/features/google/`: add the optional Tag Manager scope to the GA4 integration (a few lines in `googleOAuth.ts` / its scope constants, commented as a fork change).
- New `src/server/features/tag-manager/`: GTM API client (Tag Manager API v2, read-only), setup analysis (pure functions, tested), Project Context read/write for `tracking-setup`.
- New MCP tools in `src/server/mcp/tools/tag-manager-tools.ts`, registered in `src/server/mcp/server.ts` next to the GA4 tools.
- Audit: tracking ID detection in the page analysis (new file under `src/server/lib/audit/`, one call from the crawl), saved into the content library page file; the `tracking-missing` issue added to the issue types and computed at finalize alongside the content library step.
- `plugins/openseo/skills/tracking-check/SKILL.md`.

No new database tables or migrations, no new environment variables, and no new worker bindings.

## Setup needed (one-off)

- Google Cloud: enable the **Tag Manager API** in the OpenSEO project.
- After deploy: reconnect Google Analytics once (Settings, then Integrations) and allow the extra Tag Manager permission.

## Limits

- Read-only: it never edits containers or GA4.
- Tracking injected by the website builder (for example Wix's built-in GA integration) or loaded only after cookie consent may not appear in the crawled HTML. Then coverage relies on the GTM and GA4 checks instead, and the report says so.
- Server-side tagging and tags firing only after user actions can't be confirmed from a crawl.

## Build phases

1. **Now**: Tag Manager tools, tracking coverage in the audit, the skill.
2. **Later**: a "Tracking" card on the dashboard; a before/after check for migrations (same IDs on old and new site); Google Ads conversion checks once the Google Ads connection exists.
