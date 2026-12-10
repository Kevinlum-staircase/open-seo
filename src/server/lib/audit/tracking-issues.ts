import type { TrackingGaps } from "@/server/lib/audit/tracking-ids";

/**
 * Fork (specs/0021): turn the tracking tally into audit issues. The return
 * type is left inferred (not DetectedIssue) so it stays RPC-serialisable when
 * it crosses the scratchpad Durable Object boundary.
 */
export function trackingIssuesFromGaps(gaps: TrackingGaps, startUrl: string) {
  return [
    ...(gaps.noneAnywhere
      ? [
          {
            issueType: "tracking-not-detected" as const,
            pageId: null,
            pageUrl: startUrl,
          },
        ]
      : []),
    // One site-level note for IDs on only some pages (not flagged per page).
    ...(gaps.partial.length > 0
      ? [
          {
            issueType: "tracking-partial" as const,
            pageId: null,
            pageUrl: startUrl,
            details: { ids: gaps.partial, pageCount: gaps.pageCount },
          },
        ]
      : []),
    ...gaps.pages.map((row) => ({
      issueType: "tracking-missing" as const,
      pageId: row.pageId,
      pageUrl: row.url,
      details: { missing: row.missing, has: row.has },
    })),
  ];
}
