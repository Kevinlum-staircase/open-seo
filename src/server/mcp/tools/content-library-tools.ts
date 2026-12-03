import { ContentLibraryService } from "@/server/features/content-library/ContentLibraryService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import {
  formatMcpTable,
  truncatedCell,
  type McpTableColumn,
} from "@/server/mcp/table";
import {
  findInternalLinksInputSchema,
  findInternalLinksResultSchema,
  pageContentInputSchema,
  pageContentResultSchema,
  searchSiteContentInputSchema,
  searchSiteContentResultSchema,
  type LinkRow,
} from "@/types/schemas/contentLibrary";

// The content library: the main content and internal links each full-site
// audit keeps (specs/0020). Free and read-only; every answer names the audit
// it read and says so when that audit has no library.

const readOnly = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
} as const;

const LINK_COLUMNS: McpTableColumn<LinkRow>[] = [
  { header: "page", value: (row) => row.url, format: truncatedCell(70) },
  { header: "title", value: (row) => row.title, format: truncatedCell(40) },
  { header: "anchor", value: (row) => row.anchor, format: truncatedCell(40) },
  { header: "where", value: (row) => (row.inContent ? "article" : "menu") },
  {
    header: "linked as",
    value: (row) => row.linkedAs,
    format: truncatedCell(70),
  },
  { header: "via", value: (row) => row.variantOf },
];

function notesText(notes: string[]) {
  return notes.length > 0
    ? `\n\nNotes:\n${notes.map((note) => `- ${note}`).join("\n")}`
    : "";
}

function auditMeta(
  context: Parameters<typeof buildProjectMeta>[0],
  projectId: string,
  auditId: string | null,
) {
  return buildProjectMeta(
    context,
    projectId,
    auditId
      ? `/p/${projectId}/audit?auditId=${auditId}&tab=links`
      : `/p/${projectId}/audit`,
  );
}

export const getPageContentTool = {
  name: "get_page_content",
  config: {
    title: "Get page content",
    description:
      "Return what the latest site audit kept of one page: title, headings, the main text (menus, header and footer removed), author and dates, images with alt text, the links on the page (in-article first) and the pages that link to it (in-article first, with anchor text). Free — reads the audit's stored content library. Defaults to the latest completed audit that started from the homepage; pass auditId for another. A snapshot of that audit, so run a new audit after editing a page. Audits run before the library existed have none, and the answer says so. Does not save anything.",
    inputSchema: {
      projectId: projectIdSchema,
      ...pageContentInputSchema.shape,
    },
    outputSchema: pageContentResultSchema.extend(optionalMetaOutputSchema),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(
    async (
      args: { projectId: string; url: string; auditId?: string },
      context,
    ) => {
      const result = await ContentLibraryService.getPageContent({
        projectId: args.projectId,
        projectDomain: context.project.domain,
        auditId: args.auditId,
        url: args.url,
      });
      const { page } = result;
      const sections = [
        page
          ? `${page.title || page.url} (${page.url}) from audit ${result.auditId}${result.auditDate ? `, ${result.auditDate.slice(0, 10)}` : ""}. ${page.wordCount} words${page.textTruncated ? ", text cut at the storage cap" : ""}. Author: ${page.author ?? "not shown"}. Published: ${page.publishedAt ?? "not shown"}. Updated: ${page.modifiedAt ?? "not shown"}.`
          : "No page content found.",
      ];
      if (page) {
        sections.push(
          `Headings:\n${page.headings.map((heading) => `${"#".repeat(heading.level)} ${heading.text}`).join("\n") || "none"}`,
          `Text:\n${page.text}`,
          `Links on this page: ${page.outgoingCounts.inContent} in the article, ${page.outgoingCounts.other} in menus and the like. Pages linking here: ${page.inboundCounts.inContent} from articles, ${page.inboundCounts.other} from elsewhere, plus ${page.inboundCounts.siteWide} from site-wide menus.`,
          page.inbound.length > 0
            ? `Pages linking here (article links first):\n${formatMcpTable(page.inbound, LINK_COLUMNS)}`
            : "No pages link here except site-wide menus.",
          "Outgoing links and images are in structuredContent.page.",
        );
      }
      return mcpResponse({
        text: sections.join("\n\n") + notesText(result.notes),
        meta: auditMeta(context, args.projectId, result.auditId),
        structuredContent: result,
      });
    },
  ),
};

export const findInternalLinksTool = {
  name: "find_internal_links",
  config: {
    title: "Find internal links",
    description:
      "List every page that links to a URL, with the anchor text and whether the link is in the article or in a menu. Counts links to the URL's variants too (trailing slash, www, http) and to the old address of a redirect to it, or of a page that names it as canonical, and says which. Use it to see what to edit when a page is renamed, merged or retired, and to find articles that have no in-article links pointing at them. Free — reads the latest completed audit's stored link index (the latest that started from the homepage, or pass auditId). Shows the top rows with counts; site-wide menu links are counted, not listed. Does not save anything.",
    inputSchema: {
      projectId: projectIdSchema,
      ...findInternalLinksInputSchema.shape,
    },
    outputSchema: findInternalLinksResultSchema.extend(
      optionalMetaOutputSchema,
    ),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(
    async (
      args: {
        projectId: string;
        url: string;
        auditId?: string;
        limit?: number;
      },
      context,
    ) => {
      const result = await ContentLibraryService.findInternalLinks({
        projectId: args.projectId,
        projectDomain: context.project.domain,
        auditId: args.auditId,
        url: args.url,
        limit: args.limit,
      });
      const { counts } = result;
      const sections = [
        result.target
          ? `Links to ${result.target} in audit ${result.auditId}: ${counts.inContent} in articles, ${counts.other} elsewhere, and ${counts.siteWide} pages through site-wide menus (not listed).`
          : "No link data.",
      ];
      if (result.links.length > 0) {
        sections.push(
          formatMcpTable(result.links, LINK_COLUMNS),
          result.truncated
            ? "More rows exist; raise limit (up to 200) to see them."
            : "",
          `Addresses counted: ${result.addressesChecked.map((a) => `${a.url} (${a.reason})`).join("; ")}.`,
        );
      }
      return mcpResponse({
        text: sections.filter(Boolean).join("\n\n") + notesText(result.notes),
        meta: auditMeta(context, args.projectId, result.auditId),
        structuredContent: result,
      });
    },
  ),
};

export const searchSiteContentTool = {
  name: "search_site_content",
  config: {
    title: "Search site content",
    description:
      "Find the pages of the latest completed site audit that mention a word or phrase (case-insensitive, whole words), with a short snippet around each match. Pass notLinkingTo (a URL) to leave out pages that already link to it in their article text: it finds articles that mention a topic but don't link to the page that covers it. Each page says whether it links to that URL in its text, only from a menu, or not at all. Also useful to find dated references ('2025', 'this year'). Plain matching, not meaning-based: judge the snippets yourself. Free — reads the audit's stored search index. Shows the top pages by mentions with totals. Does not save anything.",
    inputSchema: {
      projectId: projectIdSchema,
      ...searchSiteContentInputSchema.shape,
    },
    outputSchema: searchSiteContentResultSchema.extend(
      optionalMetaOutputSchema,
    ),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(
    async (
      args: {
        projectId: string;
        query: string;
        auditId?: string;
        notLinkingTo?: string;
        limit?: number;
      },
      context,
    ) => {
      const result = await ContentLibraryService.searchSiteContent({
        projectId: args.projectId,
        projectDomain: context.project.domain,
        auditId: args.auditId,
        query: args.query,
        notLinkingTo: args.notLinkingTo,
        limit: args.limit,
      });
      const sections = [
        result.auditId
          ? `"${result.query}" appears on ${result.matchedPages} pages (${result.totalMentions} mentions) in audit ${result.auditId}${result.excludedAlreadyLinking > 0 ? `; ${result.excludedAlreadyLinking} more already link in their text and are left out` : ""}.`
          : "No content to search.",
        ...result.pages.map(
          (page) =>
            `- ${page.url} (${page.title || "no title"}), ${page.mentions} mention${page.mentions === 1 ? "" : "s"}${page.linksToTarget ? `, links to target: ${page.linksToTarget}` : ""}\n${page.snippets.map((snippet) => `    ${snippet}`).join("\n")}`,
        ),
        result.truncated ? "More pages match; raise limit (up to 100)." : "",
      ];
      return mcpResponse({
        text: sections.filter(Boolean).join("\n") + notesText(result.notes),
        meta: auditMeta(context, args.projectId, result.auditId),
        structuredContent: result,
      });
    },
  ),
};
