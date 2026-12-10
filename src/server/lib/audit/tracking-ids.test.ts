import { describe, expect, it } from "vitest";
import {
  detectTrackingIds,
  findTrackingGaps,
  type TrackingIds,
} from "@/server/lib/audit/tracking-ids";

const NONE: TrackingIds = { gtm: [], ga4: [], ads: [], meta: [] };
const ids = (partial: Partial<TrackingIds>): TrackingIds => ({
  ...NONE,
  ...partial,
});

describe("detectTrackingIds", () => {
  it("finds GTM, gtag (G-), Google Ads (AW-) and Meta pixel snippets", () => {
    const html = `
      <script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4"></script>
      <script>
        gtag('config', 'G-ABC123DEF4');
        gtag('config', 'AW-123456789');
        fbq('init', '1234567890123456');
        (function(w,d,s,l,i){})(window,document,'script','dataLayer','GTM-ABCD123');
      </script>
      <noscript><img src="https://www.facebook.com/tr?id=1234567890123456&ev=PageView"></noscript>`;

    expect(detectTrackingIds(html)).toEqual({
      gtm: ["GTM-ABCD123"],
      ga4: ["G-ABC123DEF4"],
      ads: ["AW-123456789"],
      meta: ["1234567890123456"],
    });
  });

  it("finds nothing on a page with no tracking, and ignores IDs in plain prose", () => {
    const html =
      "<p>Our code G-ABC123DEF4 and GTM-ABCD123 are in the text.</p>";

    expect(detectTrackingIds(html)).toEqual(NONE);
  });
});

const page = (n: number, tracking: TrackingIds) => ({
  pageId: `p${n}`,
  url: `https://site.test/${n}`,
  ids: tracking,
});

describe("findTrackingGaps", () => {
  it("expects the most common ID of each kind and flags pages without it", () => {
    const gaps = findTrackingGaps([
      page(1, ids({ ga4: ["G-MAIN"], gtm: ["GTM-MAIN"] })),
      page(2, ids({ ga4: ["G-MAIN"], gtm: ["GTM-MAIN"] })),
      page(3, ids({ ga4: ["G-OLD"] })),
    ]);

    expect(gaps.expected).toEqual({ ga4: "G-MAIN", gtm: "GTM-MAIN" });
    expect(gaps.pages).toEqual([
      {
        pageId: "p3",
        url: "https://site.test/3",
        missing: [
          { kind: "gtm", expected: "GTM-MAIN" },
          // A different ID of the same kind still counts as missing the site's own.
          { kind: "ga4", expected: "G-MAIN" },
        ],
        has: ids({ ga4: ["G-OLD"] }),
      },
    ]);
  });

  it("does not flag pages for an ID found on fewer than half of them", () => {
    const gaps = findTrackingGaps([
      page(1, ids({ ga4: ["G-MAIN"], meta: ["1234567890"] })),
      page(2, ids({ ga4: ["G-MAIN"] })),
      page(3, ids({ ga4: ["G-MAIN"] })),
    ]);

    expect(gaps.pages).toEqual([]);
    expect(gaps.expected).toEqual({ ga4: "G-MAIN" });
    expect(gaps.partial).toEqual([
      { kind: "meta", id: "1234567890", pages: 1 },
    ]);
  });

  it("notes a site where no page has any tracking ID, without flagging pages", () => {
    const gaps = findTrackingGaps([page(1, NONE), page(2, NONE)]);

    expect(gaps.noneAnywhere).toBe(true);
    expect(gaps.pages).toEqual([]);
  });
});
