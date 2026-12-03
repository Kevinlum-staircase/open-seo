import {
  CONTENT_LIBRARY_VERSION,
  type BatchLinksPage,
  type LinkIndexFile,
} from "@/server/features/content-library/contentLibraryFiles";

/** A link on at least this share of crawled pages is site-wide. */
const SITE_WIDE_SHARE = 0.5;
/** Below this many pages the share means nothing (2 of 3 pages is not a menu). */
const SITE_WIDE_MIN_PAGES = 10;

/**
 * Builds the site's link index from the batch link files, in two passes so a
 * big site never holds every link in memory at once: the first pass counts
 * which pages link to which target, the second keeps the edges that are not
 * site-wide. Feed both passes the same batches. A page that appears in two
 * batch files (a retried step that batched differently) counts once. A target
 * linked from at least half the crawled pages is site-wide whatever the markup
 * said, which catches builders whose menus are plain divs.
 */
export function createLinkIndexBuilder() {
  const pagesById = new Map<string, Omit<BatchLinksPage, "links">>();
  const linkingPages = new Map<string, number>();
  const counted = new Set<string>();

  let pages: LinkIndexFile["pages"] = [];
  let indexById = new Map<string, number>();
  let siteWide = new Map<string, number>();
  const edges: LinkIndexFile["edges"] = [];
  let siteWideCounts: number[] = [];
  const edged = new Set<string>();

  return {
    /** Pass 1. */
    count(batch: BatchLinksPage[]) {
      for (const { links, ...page } of batch) {
        if (counted.has(page.id)) continue;
        counted.add(page.id);
        pagesById.set(page.id, page);
        if (!page.hasContent) continue;
        for (const to of new Set(links.map((link) => link.to))) {
          linkingPages.set(to, (linkingPages.get(to) ?? 0) + 1);
        }
      }
    },
    /** Between the passes: fixes the page order and the site-wide targets. */
    endCount() {
      pages = [...pagesById.values()];
      pages.sort((a, b) => a.url.localeCompare(b.url));
      indexById = new Map(pages.map((page, index) => [page.id, index]));
      siteWideCounts = pages.map(() => 0);
      const htmlPageCount = pages.filter((page) => page.hasContent).length;
      if (htmlPageCount < SITE_WIDE_MIN_PAGES) return;
      for (const [to, count] of linkingPages) {
        if (count / htmlPageCount >= SITE_WIDE_SHARE) siteWide.set(to, count);
      }
    },
    /** Pass 2. */
    addEdges(batch: BatchLinksPage[]) {
      for (const page of batch) {
        const from = indexById.get(page.id);
        if (from === undefined || edged.has(page.id)) continue;
        edged.add(page.id);
        for (const link of page.links) {
          if (siteWide.has(link.to)) {
            siteWideCounts[from] += 1;
            continue;
          }
          edges.push({
            from,
            to: link.to,
            text: link.inContent ? link.text : null,
            inContent: link.inContent,
          });
        }
      }
    },
    build(): LinkIndexFile {
      return {
        version: CONTENT_LIBRARY_VERSION,
        htmlPageCount: pages.filter((page) => page.hasContent).length,
        pages,
        edges,
        siteWideTargets: [...siteWide].map(([to, pageCount]) => ({
          to,
          pages: pageCount,
        })),
        siteWideCounts,
      };
    },
  };
}
