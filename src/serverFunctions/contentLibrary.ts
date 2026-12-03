import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ContentLibraryService } from "@/server/features/content-library/ContentLibraryService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import type { WithoutIndexSignatures } from "@/serverFunctions/auditSearchCheck";
import {
  findInternalLinksInputSchema,
  inArticleOrphansInputSchema,
  pageContentInputSchema,
  searchSiteContentInputSchema,
} from "@/types/schemas/contentLibrary";

// The Internal links tab on the audit results page (specs/0020). The audit is
// always the one being viewed. The answers are loose Zod objects (for MCP), so
// each handler drops their index signatures the way auditSearchCheck.ts does.
const auditRequired = { auditId: true } as const;
const withProject = { projectId: z.string().min(1) };

export const getPageLinks = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(pageContentInputSchema.required(auditRequired).extend(withProject))
  .handler(async ({ data, context }) => {
    const result: WithoutIndexSignatures<
      Awaited<ReturnType<typeof ContentLibraryService.getPageContent>>
    > = await ContentLibraryService.getPageContent({
      ...data,
      projectId: context.projectId,
      projectDomain: context.project.domain,
    });
    return result;
  });

export const getLinksToPage = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    findInternalLinksInputSchema.required(auditRequired).extend(withProject),
  )
  .handler(async ({ data, context }) => {
    const result: WithoutIndexSignatures<
      Awaited<ReturnType<typeof ContentLibraryService.findInternalLinks>>
    > = await ContentLibraryService.findInternalLinks({
      ...data,
      projectId: context.projectId,
      projectDomain: context.project.domain,
    });
    return result;
  });

export const searchPageText = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    searchSiteContentInputSchema.required(auditRequired).extend(withProject),
  )
  .handler(async ({ data, context }) => {
    const result: WithoutIndexSignatures<
      Awaited<ReturnType<typeof ContentLibraryService.searchSiteContent>>
    > = await ContentLibraryService.searchSiteContent({
      ...data,
      projectId: context.projectId,
      projectDomain: context.project.domain,
    });
    return result;
  });

export const getInArticleOrphans = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(inArticleOrphansInputSchema.extend(withProject))
  .handler(async ({ data, context }) => {
    const result: WithoutIndexSignatures<
      Awaited<ReturnType<typeof ContentLibraryService.getInArticleOrphans>>
    > = await ContentLibraryService.getInArticleOrphans({
      ...data,
      projectId: context.projectId,
      projectDomain: context.project.domain,
    });
    return result;
  });
