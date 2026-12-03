/**
 * Reads the content library for the MCP tools and the app's Internal links
 * tab. The files are written by the audit worker (contentLibraryWriter.ts);
 * everything here is read-only, free, and capped so a big site can't swamp a
 * chat.
 */
import { env } from "cloudflare:workers";
import {
  contentKeys,
  linkIndexFileSchema,
  pageContentFileSchema,
  searchIndexFileSchema,
  type LinkIndexFile,
} from "@/server/features/content-library/contentLibraryFiles";
import { AuditSearchCheckQueries } from "@/server/features/audit-search-check/auditSearchCheckQueries";
import { pickDefaultAudit } from "@/server/features/audit-search-check/searchCheckRules";
import {
  addressesFor,
  findPageIndex,
  keyOf,
  linkRows,
  phrasePattern,
  resolveUrl,
  siteWidePagesFor,
  slashTwin,
  snippetsFor,
} from "@/server/features/content-library/linkLookup";
import type {
  FindInternalLinksResult,
  InArticleOrphansResult,
  PageContentResult,
  SearchSiteContentResult,
} from "@/types/schemas/contentLibrary";

const DEFAULT_LINK_ROWS = 50;
const DEFAULT_SEARCH_PAGES = 30;
const MAX_OUTGOING_LINKS = 100;
const MAX_INBOUND_LINKS = 50;
const MAX_IMAGES = 50;
const NO_LIBRARY_NOTE =
  "This audit has no content library. Audits run before the feature was switched on don't. Run a new site audit and try again.";

type AuditScope = {
  projectId: string;
  projectDomain: string | null;
  auditId?: string;
};

type Opened =
  | { index: LinkIndexFile; base: Base }
  | { index: null; base: Base };
type Base = {
  auditId: string | null;
  auditStartUrl: string | null;
  auditDate: string | null;
  pagesInLibrary: number | null;
  notes: string[];
};

async function readJson(key: string): Promise<unknown> {
  const object = await env.R2.get(key);
  return object ? object.json() : null;
}

const emptyBase = (notes: string[], auditId: string | null = null): Base => ({
  auditId,
  auditStartUrl: null,
  auditDate: null,
  pagesInLibrary: null,
  notes,
});

/** Finds the audit (the latest full-site one by default) and its link index. */
async function openLibrary(scope: AuditScope): Promise<Opened> {
  const notes: string[] = [];
  let audit;
  if (scope.auditId) {
    audit = await AuditSearchCheckQueries.getAudit(
      scope.projectId,
      scope.auditId,
    );
  } else {
    const completed = await AuditSearchCheckQueries.listCompletedAudits(
      scope.projectId,
    );
    const picked = pickDefaultAudit(completed, scope.projectDomain);
    audit = picked?.audit;
    if (picked && !picked.isHomepageAudit) {
      notes.push(
        `No completed audit started from the homepage, so the latest completed audit was used (start URL ${picked.audit.startUrl}). Pages it did not crawl are not in the library.`,
      );
    }
  }
  if (!audit) {
    return {
      index: null,
      base: emptyBase([
        scope.auditId
          ? `Audit ${scope.auditId} not found in this project.`
          : "No completed site audit exists for this project yet. Start one with run_site_audit, then try again.",
      ]),
    };
  }
  const base: Base = {
    auditId: audit.id,
    auditStartUrl: audit.startUrl,
    auditDate: audit.startedAt ? new Date(audit.startedAt).toISOString() : null,
    pagesInLibrary: null,
    notes,
  };
  if (audit.status !== "completed") {
    notes.push(
      `Audit ${audit.id} is ${audit.status}, not completed. The library is built when an audit finishes.`,
    );
    return { index: null, base };
  }
  const parsed = linkIndexFileSchema.safeParse(
    await readJson(contentKeys.linkIndex(scope.projectId, audit.id)),
  );
  if (!parsed.success) {
    notes.push(NO_LIBRARY_NOTE);
    return { index: null, base };
  }
  return {
    index: parsed.data,
    base: { ...base, pagesInLibrary: parsed.data.htmlPageCount },
  };
}

async function getPageContent(
  scope: AuditScope & { url: string },
): Promise<PageContentResult> {
  const { index, base } = await openLibrary(scope);
  if (!index) return { ...base, page: null };
  const url = resolveUrl(scope.url, base.auditStartUrl);
  const position = findPageIndex(index, url);
  const indexed = index.pages[position];
  if (!indexed?.hasContent) {
    base.notes.push(
      indexed
        ? `${indexed.url} was crawled but has no kept content (a redirect, error or non-HTML file).`
        : `${url} is not in this audit's library. It may not have been crawled.`,
    );
    return { ...base, page: null };
  }
  const file = pageContentFileSchema.safeParse(
    await readJson(
      contentKeys.page(scope.projectId, base.auditId!, indexed.id),
    ),
  );
  if (!file.success) {
    base.notes.push("The page's content file is missing or unreadable.");
    return { ...base, page: null };
  }
  const page = file.data;

  const accepted = addressesFor(index, indexed.url);
  const inbound = linkRows(index, accepted, keyOf(indexed.url));
  const outgoing = [...page.links];
  outgoing.sort((a, b) => Number(b.inContent) - Number(a.inContent));
  const outgoingInContent = outgoing.filter((link) => link.inContent).length;
  const inboundInContent = inbound.filter((row) => row.inContent).length;
  return {
    ...base,
    page: {
      url: page.url,
      title: page.title,
      metaDescription: page.metaDescription,
      canonicalUrl: page.canonicalUrl,
      statusCode: page.statusCode,
      wordCount: page.wordCount,
      headings: page.headings,
      text: page.text,
      textTruncated: page.truncated,
      author: page.author,
      publishedAt: page.publishedAt,
      modifiedAt: page.modifiedAt,
      images: page.images.slice(0, MAX_IMAGES),
      outgoing: outgoing
        .slice(0, MAX_OUTGOING_LINKS)
        .map(({ to, text, inContent }) => ({ to, text, inContent })),
      outgoingCounts: {
        inContent: outgoingInContent,
        other: outgoing.length - outgoingInContent,
      },
      inbound: inbound.slice(0, MAX_INBOUND_LINKS),
      inboundCounts: {
        inContent: inboundInContent,
        other: inbound.length - inboundInContent,
        siteWide: siteWidePagesFor(index, accepted),
      },
    },
  };
}

async function findInternalLinks(
  scope: AuditScope & { url: string; limit?: number },
): Promise<FindInternalLinksResult> {
  const empty = {
    target: null,
    addressesChecked: [],
    links: [],
    counts: { inContent: 0, other: 0, siteWide: 0 },
    truncated: false,
  };
  const { index, base } = await openLibrary(scope);
  if (!index) return { ...base, ...empty };

  const url = resolveUrl(scope.url, base.auditStartUrl);
  const exactKey = keyOf(url);
  const accepted = addressesFor(index, url);
  const rows = linkRows(index, accepted, exactKey);
  const limit = scope.limit ?? DEFAULT_LINK_ROWS;
  const inContent = rows.filter((row) => row.inContent).length;

  const target = index.pages[findPageIndex(index, url)];
  if (target?.redirectUrl) {
    base.notes.push(
      `${target.url} redirects to ${target.redirectUrl}. Links to that address are separate: ask for it too.`,
    );
  }
  if (!target) {
    base.notes.push(
      `${url} was not crawled in this audit, so only links to the address as written are counted.`,
    );
  }
  return {
    ...base,
    target: url,
    addressesChecked: [...accepted].map(([address, reason]) => ({
      url: address,
      reason,
    })),
    links: rows.slice(0, limit),
    counts: {
      inContent,
      other: rows.length - inContent,
      siteWide: siteWidePagesFor(index, accepted),
    },
    truncated: rows.length > limit,
  };
}

async function searchSiteContent(
  scope: AuditScope & { query: string; notLinkingTo?: string; limit?: number },
): Promise<SearchSiteContentResult> {
  const empty = {
    query: scope.query,
    matchedPages: 0,
    totalMentions: 0,
    pages: [],
    excludedAlreadyLinking: 0,
    truncated: false,
  };
  const { index, base } = await openLibrary(scope);
  if (!index) return { ...base, ...empty };
  const search = searchIndexFileSchema.safeParse(
    await readJson(contentKeys.searchIndex(scope.projectId, base.auditId!)),
  );
  if (!search.success) {
    base.notes.push(NO_LIBRARY_NOTE);
    return { ...base, ...empty };
  }

  // Which pages already link to the target, in their text or only in menus.
  const inContentLinkers = new Set<string>();
  const anyLinkers = new Set<string>();
  let targetKey: string | null = null;
  if (scope.notLinkingTo) {
    const notLinkingTo = resolveUrl(scope.notLinkingTo, base.auditStartUrl);
    targetKey = keyOf(notLinkingTo);
    const accepted = addressesFor(index, notLinkingTo);
    for (const edge of index.edges) {
      if (!accepted.has(keyOf(edge.to))) continue;
      const id = index.pages[edge.from].id;
      anyLinkers.add(id);
      if (edge.inContent) inContentLinkers.add(id);
    }
  }

  const pattern = phrasePattern(scope.query);
  const found: SearchSiteContentResult["pages"] = [];
  let totalMentions = 0;
  let excluded = 0;
  for (const page of search.data.pages) {
    const { mentions, snippets } = snippetsFor(page.text, pattern);
    if (mentions === 0) continue;
    let linksToTarget: SearchSiteContentResult["pages"][number]["linksToTarget"] =
      null;
    if (targetKey) {
      if (keyOf(page.url) === targetKey) continue;
      if (inContentLinkers.has(page.id)) {
        excluded += 1;
        continue;
      }
      linksToTarget = anyLinkers.has(page.id) ? "menu-only" : "no";
    }
    totalMentions += mentions;
    found.push({
      url: page.url,
      title: page.title,
      mentions,
      snippets,
      linksToTarget,
    });
  }
  found.sort((a, b) => b.mentions - a.mentions || a.url.localeCompare(b.url));
  const limit = scope.limit ?? DEFAULT_SEARCH_PAGES;
  if (search.data.pages.some((page) => page.truncated)) {
    base.notes.push(
      `Search covers the first ${search.data.textCharsPerPage} characters of each page's text; longer pages are cut.`,
    );
  }
  return {
    ...base,
    query: scope.query,
    matchedPages: found.length,
    totalMentions,
    pages: found.slice(0, limit),
    excludedAlreadyLinking: excluded,
    truncated: found.length > limit,
  };
}

/** Pages no other page links to from its article text (only menus, if at all). */
async function getInArticleOrphans(
  scope: AuditScope & { limit?: number },
): Promise<InArticleOrphansResult> {
  const { index, base } = await openLibrary(scope);
  if (!index) return { ...base, total: 0, pages: [] };
  const linked = new Set<string>();
  const menuLinks = new Map<string, number>();
  for (const edge of index.edges) {
    const key = keyOf(edge.to);
    if (edge.inContent) linked.add(key);
    else menuLinks.set(key, (menuLinks.get(key) ?? 0) + 1);
  }
  const startKey = base.auditStartUrl ? keyOf(base.auditStartUrl) : null;
  const orphans = index.pages
    .filter((page) => page.hasContent)
    .filter((page) => {
      const key = keyOf(page.url);
      return (
        key !== startKey && !linked.has(key) && !linked.has(slashTwin(key))
      );
    })
    .map((page) => ({
      url: page.url,
      title: page.title,
      menuLinks: menuLinks.get(keyOf(page.url)) ?? 0,
    }));
  return {
    ...base,
    total: orphans.length,
    pages: orphans.slice(0, scope.limit ?? 100),
  };
}

export const ContentLibraryService = {
  getPageContent,
  findInternalLinks,
  searchSiteContent,
  getInArticleOrphans,
};
