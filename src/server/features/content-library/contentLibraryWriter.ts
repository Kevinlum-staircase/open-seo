/**
 * Writes the content library from the audit worker: per-page files and one
 * link file per persisted batch during the crawl, then the link index and the
 * search index at finalize. Keys come from page ids, which are deterministic,
 * so a retried step overwrites its own files.
 */
import { env } from "cloudflare:workers";
import {
  batchLinksFileSchema,
  CONTENT_LIBRARY_VERSION,
  contentKeys,
  pageContentFileSchema,
  type BatchLinksFile,
  type PageContentFile,
  type SearchIndexFile,
} from "@/server/features/content-library/contentLibraryFiles";
import { createLinkIndexBuilder } from "@/server/features/content-library/linkIndex";
import { sha256Hex } from "@/server/lib/audit/ids";
import type { CrawledPageResult } from "@/server/lib/audit/types";

/** R2 requests in flight at once, so a batch can't pile up memory or subrequests. */
const R2_CONCURRENCY = 8;
/** Characters of page text the search index may hold in total. */
const SEARCH_TEXT_BUDGET_CHARS = 8_000_000;
const MIN_SEARCH_CHARS_PER_PAGE = 2_000;
const MAX_SEARCH_CHARS_PER_PAGE = 200_000;

async function inGroups<T>(items: T[], run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += R2_CONCURRENCY) {
    await Promise.all(items.slice(start, start + R2_CONCURRENCY).map(run));
  }
}

function putJson(key: string, value: unknown) {
  return env.R2.put(key, JSON.stringify(value), {
    httpMetadata: { contentType: "application/json" },
  });
}

async function getJson(key: string): Promise<unknown> {
  const object = await env.R2.get(key);
  return object ? object.json() : null;
}

/** The fields of a crawled page the library keeps. */
export type LibraryPage = Pick<
  CrawledPageResult,
  | "id"
  | "url"
  | "title"
  | "metaDescription"
  | "canonicalUrl"
  | "redirectUrl"
  | "statusCode"
  | "wordCount"
  | "content"
  | "tracking"
>;

function toPageContentFile(page: LibraryPage): PageContentFile | null {
  const content = page.content;
  if (!content) return null;
  return {
    version: CONTENT_LIBRARY_VERSION,
    pageId: page.id,
    url: page.url,
    title: page.title,
    metaDescription: page.metaDescription,
    canonicalUrl: page.canonicalUrl,
    statusCode: page.statusCode,
    wordCount: page.wordCount,
    headings: content.headings,
    text: content.text,
    truncated: content.truncated,
    author: content.author,
    publishedAt: content.publishedAt,
    modifiedAt: content.modifiedAt,
    images: content.images,
    links: content.links.map((link) => ({
      to: link.targetUrl,
      text: link.anchor,
      inContent: link.inContent,
      nofollow: link.isNofollow,
    })),
    tracking: page.tracking,
  };
}

/**
 * Persists one batch of crawled pages: a content file per HTML page and one
 * link file for the batch. The page ids must already be set.
 */
export async function writeContentBatch(input: {
  projectId: string;
  auditId: string;
  pages: LibraryPage[];
}) {
  const { projectId, auditId, pages } = input;
  const batch: BatchLinksFile = {
    version: CONTENT_LIBRARY_VERSION,
    pages: pages.map((page) => ({
      id: page.id,
      url: page.url,
      title: page.title,
      statusCode: page.statusCode,
      canonicalUrl: page.canonicalUrl,
      redirectUrl: page.redirectUrl,
      hasContent: page.content !== undefined,
      links: (page.content?.links ?? []).map((link) => ({
        to: link.targetUrl,
        text: link.anchor,
        inContent: link.inContent,
      })),
    })),
  };
  const pageIds = pages.map((page) => page.id);
  pageIds.sort((a, b) => a.localeCompare(b));
  const batchHash = (await sha256Hex(pageIds.join("|"))).slice(0, 32);
  await putJson(contentKeys.batchLinks(projectId, auditId, batchHash), batch);
  await inGroups(pages, async (page) => {
    const file = toPageContentFile(page);
    if (file)
      await putJson(contentKeys.page(projectId, auditId, page.id), file);
  });
}

async function* readBatchLinkFiles(projectId: string, auditId: string) {
  const prefix = contentKeys.batchLinksPrefix(projectId, auditId);
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const listed = await env.R2.list({ prefix, cursor });
    keys.push(...listed.objects.map((object) => object.key));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  for (const key of keys) {
    const parsed = batchLinksFileSchema.safeParse(await getJson(key));
    if (parsed.success) yield parsed.data.pages;
  }
}

/**
 * Builds `link-index.json` from the batch link files and `search-index.json`
 * from the page files. Runs once, at finalize.
 */
export async function writeContentLibraryIndexes(input: {
  projectId: string;
  auditId: string;
}) {
  const { projectId, auditId } = input;
  const builder = createLinkIndexBuilder();
  for await (const pages of readBatchLinkFiles(projectId, auditId)) {
    builder.count(pages);
  }
  builder.endCount();
  for await (const pages of readBatchLinkFiles(projectId, auditId)) {
    builder.addEdges(pages);
  }
  const linkIndex = builder.build();
  await putJson(contentKeys.linkIndex(projectId, auditId), linkIndex);

  const withContent = linkIndex.pages.filter((page) => page.hasContent);
  const charsPerPage = Math.min(
    MAX_SEARCH_CHARS_PER_PAGE,
    Math.max(
      MIN_SEARCH_CHARS_PER_PAGE,
      Math.floor(SEARCH_TEXT_BUDGET_CHARS / Math.max(withContent.length, 1)),
    ),
  );
  const searchPages: SearchIndexFile["pages"] = [];
  await inGroups(withContent, async (page) => {
    const parsed = pageContentFileSchema.safeParse(
      await getJson(contentKeys.page(projectId, auditId, page.id)),
    );
    if (!parsed.success) return;
    const file = parsed.data;
    searchPages.push({
      id: page.id,
      url: page.url,
      title: page.title,
      // A slice of a long string can keep the whole file's text alive.
      text: structuredClone(file.text.slice(0, charsPerPage)),
      truncated: file.truncated || file.text.length > charsPerPage,
    });
  });
  searchPages.sort((a, b) => a.url.localeCompare(b.url));
  await putJson(contentKeys.searchIndex(projectId, auditId), {
    version: CONTENT_LIBRARY_VERSION,
    textCharsPerPage: charsPerPage,
    pages: searchPages,
  } satisfies SearchIndexFile);
  return { pages: linkIndex.pages.length, searchable: searchPages.length };
}
