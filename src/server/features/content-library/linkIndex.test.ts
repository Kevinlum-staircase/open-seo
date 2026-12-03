import { describe, expect, it } from "vitest";
import type { BatchLinksPage } from "@/server/features/content-library/contentLibraryFiles";
import { createLinkIndexBuilder } from "@/server/features/content-library/linkIndex";

const page = (n: number, links: BatchLinksPage["links"]): BatchLinksPage => ({
  id: `p${n}`,
  url: `https://example.com/page-${String(n).padStart(2, "0")}`,
  title: `Page ${n}`,
  statusCode: 200,
  canonicalUrl: null,
  redirectUrl: null,
  hasContent: true,
  links,
});

function build(pages: BatchLinksPage[]) {
  const builder = createLinkIndexBuilder();
  builder.count(pages);
  builder.endCount();
  builder.addEdges(pages);
  return builder.build();
}

describe("link index", () => {
  it("treats a target linked from at least half the pages as site-wide, even when the markup said in-content", () => {
    // /about is on 6 of 12 pages (exactly half); /guide is on 2.
    const pages = Array.from({ length: 12 }, (_, n) =>
      page(n, [
        ...(n < 6
          ? [
              {
                to: "https://example.com/about",
                text: "About",
                inContent: true,
              },
            ]
          : []),
        ...(n < 2
          ? [
              {
                to: "https://example.com/guide",
                text: "Guide",
                inContent: true,
              },
            ]
          : []),
      ]),
    );
    const index = build(pages);
    expect(index.siteWideTargets).toEqual([
      { to: "https://example.com/about", pages: 6 },
    ]);
    expect(index.edges.map((edge) => edge.to)).toEqual([
      "https://example.com/guide",
      "https://example.com/guide",
    ]);
    expect(index.siteWideCounts.slice(0, 7)).toEqual([1, 1, 1, 1, 1, 1, 0]);
  });

  it("applies no site-wide rule to a small site, and counts a page that appears in two batches once", () => {
    const first = page(0, [
      { to: "https://example.com/a", text: "A", inContent: true },
    ]);
    const second = page(1, [
      { to: "https://example.com/a", text: "A", inContent: true },
    ]);
    const index = build([first, second, first]);
    expect(index.siteWideTargets).toEqual([]);
    expect(index.pages).toHaveLength(2);
    expect(index.edges).toHaveLength(2);
  });
});
