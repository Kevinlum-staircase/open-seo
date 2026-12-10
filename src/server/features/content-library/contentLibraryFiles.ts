/**
 * The content library's files in R2, written by the audit worker during and
 * after a crawl and read by the app worker. They live under the audit's own
 * prefix, so deleting an audit or a project deletes them too.
 */
import { z } from "zod";

export const CONTENT_LIBRARY_VERSION = 1;

/** A link as kept per page: target, anchor text and where it sits. */
const pageLinkSchema = z.object({
  to: z.string(),
  text: z.string().nullable(),
  inContent: z.boolean(),
});

/** `content/{pageId}.json`: one crawled HTML page's main content. */
export const pageContentFileSchema = z.object({
  version: z.literal(CONTENT_LIBRARY_VERSION),
  pageId: z.string(),
  url: z.string(),
  title: z.string(),
  metaDescription: z.string(),
  canonicalUrl: z.string().nullable(),
  statusCode: z.number(),
  wordCount: z.number(),
  headings: z.array(z.object({ level: z.number(), text: z.string() })),
  text: z.string(),
  truncated: z.boolean(),
  author: z.string().nullable(),
  publishedAt: z.string().nullable(),
  modifiedAt: z.string().nullable(),
  images: z.array(z.object({ src: z.string(), alt: z.string().nullable() })),
  links: z.array(pageLinkSchema.extend({ nofollow: z.boolean() })),
  /** Tracking IDs the page loads (specs/0021). Absent in older files. */
  tracking: z
    .object({
      gtm: z.array(z.string()),
      ga4: z.array(z.string()),
      ads: z.array(z.string()),
      meta: z.array(z.string()),
    })
    .optional(),
});
export type PageContentFile = z.infer<typeof pageContentFileSchema>;

/** One crawled page's row in a batch link file and in the link index. */
const indexedPageSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  statusCode: z.number(),
  canonicalUrl: z.string().nullable(),
  redirectUrl: z.string().nullable(),
  /** False for redirects, errors and non-HTML files: no content file. */
  hasContent: z.boolean(),
});

/** `links/batch-{hash}.json`: the links of one persisted batch of pages. */
export const batchLinksFileSchema = z.object({
  version: z.literal(CONTENT_LIBRARY_VERSION),
  pages: z.array(indexedPageSchema.extend({ links: z.array(pageLinkSchema) })),
});
export type BatchLinksFile = z.infer<typeof batchLinksFileSchema>;
export type BatchLinksPage = BatchLinksFile["pages"][number];

/** `link-index.json`: every internal link of the audit, built at finalize. */
export const linkIndexFileSchema = z.object({
  version: z.literal(CONTENT_LIBRARY_VERSION),
  /** Crawled HTML pages the site-wide share is measured against. */
  htmlPageCount: z.number(),
  pages: z.array(indexedPageSchema),
  /**
   * Links that are not site-wide, by index into `pages`. In-content links keep
   * their anchor text; the rest (sidebars and the like) do not.
   */
  edges: z.array(
    z.object({
      from: z.number(),
      to: z.string(),
      text: z.string().nullable(),
      inContent: z.boolean(),
    }),
  ),
  /** Targets linked from at least half the pages (the menu and footer). */
  siteWideTargets: z.array(z.object({ to: z.string(), pages: z.number() })),
  /** Per page (same order as `pages`): how many site-wide links it carries. */
  siteWideCounts: z.array(z.number()),
});
export type LinkIndexFile = z.infer<typeof linkIndexFileSchema>;

/** `search-index.json`: the plain main text of every page, in one file. */
export const searchIndexFileSchema = z.object({
  version: z.literal(CONTENT_LIBRARY_VERSION),
  /** Characters of text kept per page; longer pages are cut. */
  textCharsPerPage: z.number(),
  pages: z.array(
    z.object({
      id: z.string(),
      url: z.string(),
      title: z.string(),
      text: z.string(),
      truncated: z.boolean(),
    }),
  ),
});
export type SearchIndexFile = z.infer<typeof searchIndexFileSchema>;

const auditPrefix = (projectId: string, auditId: string) =>
  `site-audit/${projectId}/${auditId}/`;

export const contentKeys = {
  page: (projectId: string, auditId: string, pageId: string) =>
    `${auditPrefix(projectId, auditId)}content/${pageId}.json`,
  batchLinks: (projectId: string, auditId: string, batchHash: string) =>
    `${auditPrefix(projectId, auditId)}links/batch-${batchHash}.json`,
  batchLinksPrefix: (projectId: string, auditId: string) =>
    `${auditPrefix(projectId, auditId)}links/`,
  linkIndex: (projectId: string, auditId: string) =>
    `${auditPrefix(projectId, auditId)}link-index.json`,
  searchIndex: (projectId: string, auditId: string) =>
    `${auditPrefix(projectId, auditId)}search-index.json`,
};
