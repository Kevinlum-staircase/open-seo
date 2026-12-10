/* eslint-disable unicorn/no-array-sort -- the TS lib target lacks toSorted, and every sort here is on an array this module built itself */
/**
 * Tracking IDs a page loads (specs/0021): Google Tag Manager containers,
 * GA4 measurement IDs, Google Ads IDs and Meta pixel IDs.
 *
 * Both functions are pure and cheap. The crawl runs the scan on untrusted
 * HTML, so it is a few fixed regexes with no nested quantifiers, and it keeps
 * at most MAX_IDS_PER_KIND matches so a hostile page can't grow the result.
 */

const TRACKING_KINDS = ["gtm", "ga4", "ads", "meta"] as const;
export type TrackingKind = (typeof TRACKING_KINDS)[number];
export type TrackingIds = Record<TrackingKind, string[]>;

const MAX_IDS_PER_KIND = 5;

// An ID counts only inside quotes, a URL or an attribute (`'GTM-X'`,
// `?id=G-X`), so prose that merely mentions "G-1234" is not picked up.
const GTM_PATTERN = /(?<=["'=/])GTM-[A-Z0-9]{4,10}(?![A-Za-z0-9])/g;
const GA4_PATTERN = /(?<=["'=/])G-[A-Z0-9]{8,12}(?![A-Za-z0-9])/g;
const ADS_PATTERN = /(?<=["'=/])AW-\d{8,11}(?![A-Za-z0-9])/g;
// `fbq('init', '123…')` and the noscript image `facebook.com/tr?id=123…`.
const META_INIT_PATTERN = /fbq\(\s*["']init["']\s*,\s*["']?(\d{8,20})/g;
const META_IMAGE_PATTERN =
  /facebook\.com\/tr\?[^"'\s>]{0,200}?\bid=(\d{8,20})/g;

function collect(html: string, pattern: RegExp, group: number): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(pattern)) {
    // Copy the match so the result never keeps the whole HTML body alive.
    found.add(String(match[group]).slice());
    if (found.size >= MAX_IDS_PER_KIND) break;
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

export function detectTrackingIds(html: string): TrackingIds {
  const meta = new Set([
    ...collect(html, META_INIT_PATTERN, 1),
    ...collect(html, META_IMAGE_PATTERN, 1),
  ]);
  return {
    gtm: collect(html, GTM_PATTERN, 0),
    ga4: collect(html, GA4_PATTERN, 0),
    ads: collect(html, ADS_PATTERN, 0),
    meta: [...meta]
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_IDS_PER_KIND),
  };
}

interface TrackedPage {
  pageId: string;
  url: string;
  ids: TrackingIds;
}

export interface MissingTracking {
  pageId: string;
  url: string;
  /** The site's expected ID for each kind this page lacks. */
  missing: Array<{ kind: TrackingKind; expected: string }>;
  /** What the page does load. */
  has: TrackingIds;
}

/** An ID found on some pages, but too few to count as the site's own. */
export interface PartialTracking {
  kind: TrackingKind;
  id: string;
  pages: number;
}

export interface TrackingGaps {
  /** The expected ID of each kind: the most common one, on at least half the pages. */
  expected: Partial<Record<TrackingKind, string>>;
  /** Pages missing at least one expected ID. */
  pages: MissingTracking[];
  /** IDs of kinds with no expected ID, found on fewer than half the pages. */
  partial: PartialTracking[];
  /** No page loaded any tracking ID at all. */
  noneAnywhere: boolean;
  /** HTML pages that were checked. */
  pageCount: number;
}

/**
 * The site's expected ID of each kind is the most common one, but only if at
 * least half the pages load it (ties go to the first alphabetically, so
 * reruns agree). A page missing an expected ID is reported; a page that
 * loads a different ID of that kind counts as missing too, since the
 * expected one is the site's own. An ID on fewer than half the pages (say a
 * Meta pixel on one landing page) is not expected anywhere: it comes back
 * in `partial` instead of flagging every other page.
 */
export function findTrackingGaps(pages: Iterable<TrackedPage>): TrackingGaps {
  const rows = [...pages];
  const expected: Partial<Record<TrackingKind, string>> = {};
  const partial: PartialTracking[] = [];
  let anyId = false;
  for (const kind of TRACKING_KINDS) {
    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const id of row.ids[kind]) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const ranked = [...counts].sort(
      ([idA, countA], [idB, countB]) =>
        countB - countA || idA.localeCompare(idB),
    );
    const [top] = ranked;
    if (!top) continue;
    anyId = true;
    if (top[1] * 2 >= rows.length) {
      expected[kind] = top[0];
    } else {
      for (const [id, count] of ranked.slice(0, MAX_IDS_PER_KIND)) {
        partial.push({ kind, id, pages: count });
      }
    }
  }

  const missingPages: MissingTracking[] = [];
  for (const row of rows) {
    const missing: MissingTracking["missing"] = [];
    for (const kind of TRACKING_KINDS) {
      const wanted = expected[kind];
      if (wanted !== undefined && !row.ids[kind].includes(wanted)) {
        missing.push({ kind, expected: wanted });
      }
    }
    if (missing.length > 0) {
      missingPages.push({
        pageId: row.pageId,
        url: row.url,
        missing,
        has: row.ids,
      });
    }
  }
  return {
    expected,
    pages: missingPages,
    partial,
    noneAnywhere: !anyId && rows.length > 0,
    pageCount: rows.length,
  };
}
