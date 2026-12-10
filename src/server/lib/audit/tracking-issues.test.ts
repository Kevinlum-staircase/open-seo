import { describe, expect, it } from "vitest";
import type { TrackingGaps } from "@/server/lib/audit/tracking-ids";
import { trackingIssuesFromGaps } from "@/server/lib/audit/tracking-issues";

const BASE: TrackingGaps = {
  expected: {},
  pages: [],
  partial: [],
  noneAnywhere: false,
  pageCount: 3,
};
const issueTypes = (gaps: Partial<TrackingGaps>) =>
  trackingIssuesFromGaps({ ...BASE, ...gaps }, "https://site.test/").map(
    (issue) => issue.issueType,
  );

describe("trackingIssuesFromGaps", () => {
  it("raises a warning per page missing the site's IDs", () => {
    expect(
      issueTypes({
        pages: [
          {
            pageId: "p2",
            url: "https://site.test/2",
            missing: [{ kind: "gtm", expected: "GTM-MAIN" }],
            has: { gtm: [], ga4: [], ads: [], meta: [] },
          },
        ],
      }),
    ).toEqual(["tracking-missing"]);
  });

  it("raises one info note, and no page warnings, for an ID on only some pages", () => {
    expect(
      issueTypes({ partial: [{ kind: "meta", id: "1234567890", pages: 1 }] }),
    ).toEqual(["tracking-partial"]);
  });

  it("notes a site with no tracking IDs anywhere", () => {
    expect(issueTypes({ noneAnywhere: true })).toEqual([
      "tracking-not-detected",
    ]);
  });
});
