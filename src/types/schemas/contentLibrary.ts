import { z } from "zod";

/** What every content library answer says about the audit it read. */
const libraryBase = {
  auditId: z.string().nullable(),
  auditStartUrl: z.string().nullable(),
  auditDate: z.string().nullable(),
  /** Crawled pages with kept content; null when the audit has no library. */
  pagesInLibrary: z.number().nullable(),
  notes: z.array(z.string()),
};

const auditIdInput = z
  .string()
  .optional()
  .describe(
    "Audit ID. If omitted, uses the latest completed audit that started from the site's homepage, or the latest completed audit with a note if there is none.",
  );

export const pageContentInputSchema = z.object({
  auditId: auditIdInput,
  url: z.string().min(1).describe("The page's URL, as crawled or close to it."),
});
export const findInternalLinksInputSchema = z.object({
  auditId: auditIdInput,
  url: z
    .string()
    .min(1)
    .describe(
      "The target URL. Links to its variants (trailing slash, www, http) and to the old address of a redirect to it are included.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("Rows shown, default 50."),
});
export const searchSiteContentInputSchema = z.object({
  auditId: auditIdInput,
  query: z
    .string()
    .min(2)
    .max(200)
    .describe("A word or phrase. Case-insensitive, whole words."),
  notLinkingTo: z
    .string()
    .optional()
    .describe(
      "A URL. Pages that already link to it in their article text are left out, and the page itself is too.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Pages shown, default 30."),
});
export const inArticleOrphansInputSchema = z.object({
  auditId: z.string().min(1),
  limit: z.number().int().min(1).max(500).optional(),
});

const linkRowSchema = z.looseObject({
  /** The page the link is on. */
  url: z.string(),
  title: z.string(),
  /** The address the link points at, which may be a variant or old address. */
  linkedAs: z.string(),
  anchor: z.string().nullable(),
  inContent: z.boolean(),
  /** Why a link to a different address counts, or null for the exact URL. */
  variantOf: z.string().nullable(),
});
export type LinkRow = z.infer<typeof linkRowSchema>;

const outgoingLinkSchema = z.looseObject({
  to: z.string(),
  text: z.string().nullable(),
  inContent: z.boolean(),
});

export const pageContentResultSchema = z.looseObject({
  ...libraryBase,
  page: z
    .looseObject({
      url: z.string(),
      title: z.string(),
      metaDescription: z.string(),
      canonicalUrl: z.string().nullable(),
      statusCode: z.number(),
      wordCount: z.number(),
      headings: z.array(z.looseObject({ level: z.number(), text: z.string() })),
      text: z.string(),
      textTruncated: z.boolean(),
      author: z.string().nullable(),
      publishedAt: z.string().nullable(),
      modifiedAt: z.string().nullable(),
      images: z.array(
        z.looseObject({ src: z.string(), alt: z.string().nullable() }),
      ),
      outgoing: z.array(outgoingLinkSchema),
      outgoingCounts: z.looseObject({
        inContent: z.number(),
        other: z.number(),
      }),
      inbound: z.array(linkRowSchema),
      inboundCounts: z.looseObject({
        inContent: z.number(),
        other: z.number(),
        /** Pages linking to it from the menu or footer, not listed above. */
        siteWide: z.number(),
      }),
    })
    .nullable(),
});
export type PageContentResult = z.infer<typeof pageContentResultSchema>;

export const findInternalLinksResultSchema = z.looseObject({
  ...libraryBase,
  target: z.string().nullable(),
  /** The addresses whose links were counted, and why each counts. */
  addressesChecked: z.array(
    z.looseObject({ url: z.string(), reason: z.string() }),
  ),
  links: z.array(linkRowSchema),
  counts: z.looseObject({
    inContent: z.number(),
    other: z.number(),
    /** Pages that link to it from the menu or footer. */
    siteWide: z.number(),
  }),
  truncated: z.boolean(),
});
export type FindInternalLinksResult = z.infer<
  typeof findInternalLinksResultSchema
>;

export const searchSiteContentResultSchema = z.looseObject({
  ...libraryBase,
  query: z.string(),
  matchedPages: z.number(),
  totalMentions: z.number(),
  pages: z.array(
    z.looseObject({
      url: z.string(),
      title: z.string(),
      mentions: z.number(),
      snippets: z.array(z.string()),
      linksToTarget: z.enum(["in-content", "menu-only", "no"]).nullable(),
    }),
  ),
  /** Left out by `notLinkingTo` because they already link in their text. */
  excludedAlreadyLinking: z.number(),
  truncated: z.boolean(),
});
export type SearchSiteContentResult = z.infer<
  typeof searchSiteContentResultSchema
>;

export const inArticleOrphansResultSchema = z.looseObject({
  ...libraryBase,
  total: z.number(),
  pages: z.array(
    z.looseObject({
      url: z.string(),
      title: z.string(),
      menuLinks: z.number(),
    }),
  ),
});
export type InArticleOrphansResult = z.infer<
  typeof inArticleOrphansResultSchema
>;
