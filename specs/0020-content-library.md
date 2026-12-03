# Content library (page content and internal links kept from every site audit)

## Status

Proposed, December 2026. Custom feature for the Staircase fork of OpenSEO. Requested by Jan.

## Why

The content team needs to know which articles link to which, and what has to change when a page is renamed, merged, retired or updated. Today a site audit reads every page's full text and every link (with its anchor text), uses them to count words and find broken links and orphan pages, and then throws them away. Only counts survive (`wordCount`, `internalLinkCount`).

Questions we want to answer (acceptance tests; Jan may add more):

1. Which articles link to `/home-equity`, and with what link text?
2. If we 301 `/post/who-pays-water-rates-tenant-or-landlord-nz`, which pages still link to the old address and need editing?
3. Which articles mention "water rates" (or "chattels", "bright-line", "interest deductibility") but don't link to the page that covers it?
4. Which articles still talk about 2025 (rates, rules, "this year") and may need a refresh?
5. Show me the text and headings of `/insights/chattels-list-in-nz` as of the last audit, and where it links to.
6. Which articles have no in-article links pointing to them (only menu links)?

## What it does

During every site audit, for each crawled HTML page, keep:

- **Main content**: the article's headings (with levels) and text, in order, with menus, header, footer, cookie banners and similar site furniture removed. Also the author and published/updated dates if the page shows them (meta tags or structured data), image URLs with their alt text, and the title, meta description and canonical already recorded.
- **Every internal link**: target URL (normalised the same way the audit does), anchor text, nofollow, and where it sits: **in-content** (inside the main content) or **site-wide** (navigation, header, footer, sidebar).

At the end of the audit, build a **link index** for the whole site: every internal link edge, flagged in-content or site-wide, with inbound counts per page. A link that appears on most crawled pages (default: at least 50%) is site-wide even if the page markup doesn't make that obvious; this catches Wix and other builders where menus aren't in `<nav>`.

Nothing is sent anywhere else, and only the project's own crawled pages are kept.

## Where it is stored

Files in the existing R2 bucket, under the audit's existing prefix, so deleting an audit or a project already deletes them (`deleteR2Prefix` on `site-audit/{projectId}/{auditId}/` in `AuditService` and `deleteProject`):

- `site-audit/{projectId}/{auditId}/content/{pageId}.json`: one file per page (main content, metadata, outgoing links).
- `site-audit/{projectId}/{auditId}/link-index.json`: the site-wide link index, written at finalize.

No new database tables or migrations. Cap each page's stored text (for example 200 KB) and mark it as truncated if cut. Write in batches as pages are persisted, not at the end, and follow the crawler's existing memory rules (`structuredClone` detaching parser strings, dynamic imports, the crawl window's byte budget).

Old audits simply have no library; the tools say so.

## How you use it

### In Claude (free MCP tools, no credits)

- `get_page_content`: for a URL (and optional `auditId`, default the latest full-site audit, same rule as `get_audit_search_checks`), return title, headings, main text, author and dates, images, outgoing links (in-content first) and inbound links (in-content first, with anchor text and the linking page's title).
- `find_internal_links`: for a target URL, every page that links to it (or to its redirect variants: trailing slash, www, http, and the old URL of a redirect), with anchor text and in-content/site-wide flag. Answers questions 1, 2 and 6.
- `search_site_content`: phrase or word search across all kept pages (case-insensitive, whole words, optional `notLinkingTo` URL), returning page, a short snippet around each match, and whether that page already links to the given URL. Answers questions 3 and 4.

Each tool caps its output (top rows plus counts), as `get_audit_search_checks` does, so a big site can't swamp a chat.

### In the app

An **Internal links** tab on the Site Audit results page (next to Issues / Pages / Performance), for the audit being viewed:

- A URL box: shows links **to** and links **from** that page, in-content first, with anchor text; site-wide links collapsed ("plus 23 menu and footer links").
- A text search box: pages that mention a phrase, with snippets, and a "doesn't link to…" filter.
- A small list of in-article orphans: pages with no in-content links pointing to them.

Plain tables in the existing audit page style. No graph visualisation in this phase.

## How it works

- **Capture** (audit worker, crawl step): extend the page analysis to separate main content from site furniture (prefer `<main>` / `<article>` / the largest content block; drop `<nav>`, `<header>`, `<footer>`, `<aside>`, and elements with common menu/cookie roles or classes), record heading levels and text, and mark each link in-content or not. Reuse `extractPageOutline` from the draft test (`src/server/features/draft-test/services/extractPageOutline.ts`) where it fits rather than writing a second extractor. Anchor text is already captured in `PageLink`.
- **Persist** (`siteAuditWorkflowPersist.ts`): write the per-page content files to R2 alongside the existing database and scratchpad writes.
- **Finalize**: build `link-index.json` (edges, in-content/site-wide flags, inbound counts, the 50% site-wide rule).
- **Read** (app worker): a small service reads the files for the tools and the tab. Redirect variants come from the audit's own page rows (`redirectUrl`) and the existing URL helpers (`normalizeUrl`, `canonicalUrlKey`).

## Limits

- It's a snapshot of the last audit. After publishing or editing, run a new audit.
- Pages the crawler can't reach (not linked, not in the sitemap, past the page limit) aren't in the library. The search check already lists the important ones.
- JavaScript-only content is captured only when the audit renders the page.
- Text search is plain matching, not meaning-based. Claude can do the judging on top (for example, deciding which mentions deserve a link).

## Build phases

1. **Now**: capture, storage, link index, the three MCP tools, the Internal links tab, tests.
2. **Next**: compare two audits (what changed on each page, links added or removed); a freshness check skill (dated references, old rates and rules, with Claude suggesting updates); suggestions for which older articles should link to a new one; a check that each article links to its hub page.
3. **Later**: export every article as clean HTML/Markdown for the WordPress migration, and feed the migration redirect planner (every internal link that needs updating when URLs change).
