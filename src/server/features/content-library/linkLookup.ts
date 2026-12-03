/**
 * URL matching over the link index: which addresses count as the same page
 * (trailing slash, www, http, a redirect's old URL, a canonical), who links
 * to them, and phrase snippets for the text search.
 */
import type { LinkIndexFile } from "@/server/features/content-library/contentLibraryFiles";
import { canonicalUrlKey, normalizeUrl } from "@/server/lib/audit/url-utils";
import type { LinkRow } from "@/types/schemas/contentLibrary";

const SNIPPETS_PER_PAGE = 3;
const SNIPPET_RADIUS = 80;

/** The address with its trailing slash added or removed. */
export function slashTwin(key: string): string {
  try {
    const url = new URL(key);
    url.pathname = url.pathname.endsWith("/")
      ? url.pathname.replace(/\/+$/, "") || "/"
      : `${url.pathname}/`;
    return url.toString();
  } catch {
    return key;
  }
}

/** A URL as the audit would see it; a path is read against the audit's site. */
export const resolveUrl = (url: string, auditStartUrl: string | null) =>
  normalizeUrl(url, auditStartUrl ?? undefined) ?? url;

export const keyOf = (url: string) => {
  const normalized = normalizeUrl(url) ?? url;
  return canonicalUrlKey(normalized);
};

export function findPageIndex(index: LinkIndexFile, url: string): number {
  const key = keyOf(url);
  const twin = slashTwin(key);
  let twinMatch = -1;
  for (const [position, page] of index.pages.entries()) {
    const pageKey = keyOf(page.url);
    if (pageKey === key) return position;
    if (pageKey === twin) twinMatch = position;
  }
  return twinMatch;
}

/**
 * Every address whose links count as links to `url`: the URL and its
 * trailing-slash twin (the key already ignores www and http), plus the old
 * address of any redirect to it and any page whose canonical points at it.
 */
export function addressesFor(index: LinkIndexFile, url: string) {
  const key = keyOf(url);
  const accepted = new Map<string, string>([
    [key, "the address asked for"],
    [slashTwin(key), "its trailing-slash twin"],
  ]);
  for (const page of index.pages) {
    const pageKey = keyOf(page.url);
    if (accepted.has(pageKey)) continue;
    if (page.redirectUrl && accepted.has(keyOf(page.redirectUrl))) {
      accepted.set(pageKey, "redirects to it");
    } else if (page.canonicalUrl && accepted.has(keyOf(page.canonicalUrl))) {
      accepted.set(pageKey, "names it as its canonical");
    }
  }
  return accepted;
}

export function linkRows(
  index: LinkIndexFile,
  accepted: Map<string, string>,
  exactKey: string,
): LinkRow[] {
  const rows: LinkRow[] = [];
  for (const edge of index.edges) {
    const edgeKey = keyOf(edge.to);
    const reason = accepted.get(edgeKey);
    if (!reason) continue;
    const from = index.pages[edge.from];
    rows.push({
      url: from.url,
      title: from.title,
      linkedAs: edge.to,
      anchor: edge.text,
      inContent: edge.inContent,
      variantOf: edgeKey === exactKey ? null : reason,
    });
  }
  rows.sort(
    (a, b) =>
      Number(b.inContent) - Number(a.inContent) || a.url.localeCompare(b.url),
  );
  return rows;
}

export function siteWidePagesFor(
  index: LinkIndexFile,
  accepted: Map<string, string>,
) {
  let pages = 0;
  for (const target of index.siteWideTargets) {
    if (accepted.has(keyOf(target.to))) pages = Math.max(pages, target.pages);
  }
  return pages;
}

export function snippetsFor(text: string, pattern: RegExp) {
  const snippets: string[] = [];
  let mentions = 0;
  for (const match of text.matchAll(pattern)) {
    mentions += 1;
    if (snippets.length >= SNIPPETS_PER_PAGE) continue;
    const start = Math.max(0, match.index - SNIPPET_RADIUS);
    const end = Math.min(
      text.length,
      match.index + match[0].length + SNIPPET_RADIUS,
    );
    snippets.push(
      `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`,
    );
  }
  return { mentions, snippets };
}

export function phrasePattern(query: string): RegExp {
  const escaped = query
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}
