/**
 * Read-only Google Tag Manager tools (specs/0021). They use the project's
 * Google Analytics connection plus its optional Tag Manager permission.
 */
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { TagManagerService } from "@/server/features/tag-manager/TagManagerService";
import { TagManagerError } from "@/server/features/tag-manager/tagManagerErrors";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { buildDashboardUrl } from "@/server/mcp/urls";

// One top-level object so the SDK can publish it: the ok and error branches
// share it (the same shape the GA4 tools use).
const outputSchema = z
  .object({
    status: z.enum(["ok", "error"]),
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        actionUrl: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const readOnly = {
  readOnlyHint: true,
  openWorldHint: true,
  destructiveHint: false,
} as const;

const projectInput = { projectId: projectIdSchema } as const;
type ProjectArgs = { projectId: string };

type ToolContext = {
  baseUrl: string;
  auth: { organizationId: string };
  project: unknown;
};

function errorResponse(
  args: ProjectArgs,
  context: ToolContext,
  error: unknown,
): CallToolResult {
  let code: string;
  if (error instanceof TagManagerError || error instanceof Ga4ReportError) {
    code = error.code;
  } else {
    throw error;
  }
  const needsSettings =
    code === "tag_manager_reconnect_required" || code.startsWith("ga4_");
  const actionUrl = needsSettings
    ? buildDashboardUrl(
        context.baseUrl,
        `/p/${args.projectId}/settings/integrations`,
      )
    : undefined;
  return mcpResponse({
    text: `${error.message}${actionUrl ? ` Continue here: ${actionUrl}` : ""}`,
    meta: buildProjectMeta(context, args.projectId),
    structuredContent: {
      status: "error",
      error: { code, message: error.message, actionUrl },
    },
  });
}

export const listTagManagerContainersTool = {
  name: "list_tag_manager_containers",
  config: {
    title: "List Tag Manager containers",
    description:
      "List the Google Tag Manager containers the connected Google account can see, with their public IDs (GTM-XXXX) and which one this project uses. Tag Manager uses the project's Google Analytics connection and needs its optional Tag Manager permission; if that is missing, the result says to reconnect Google Analytics. Read-only. Uses no credits.",
    inputSchema: projectInput,
    outputSchema,
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(async (args: ProjectArgs, context) => {
    try {
      const result = await TagManagerService.listContainers(args.projectId);
      const lines = result.containers.map(
        (c) =>
          `- ${c.publicId} ${c.name} (${c.accountName}) ${c.path}${c.selected ? " [used by this project]" : ""}`,
      );
      return mcpResponse({
        text: lines.length
          ? lines.join("\n")
          : "No Tag Manager containers are visible to the connected Google account.",
        meta: buildProjectMeta(context, args.projectId),
        structuredContent: { status: "ok" as const, ...result },
      });
    } catch (error) {
      return errorResponse(args, context, error);
    }
  }),
};

const setInput = {
  projectId: projectIdSchema,
  containerPath: z
    .string()
    .regex(/^accounts\/\d+\/containers\/\d+$/)
    .describe(
      "The container's path from list_tag_manager_containers, like accounts/123/containers/456.",
    ),
} as const;

export const setTagManagerContainerTool = {
  name: "set_tag_manager_container",
  config: {
    title: "Set Tag Manager container",
    description:
      "Choose which Tag Manager container this project uses. The choice is saved in Project Context as the `tracking-setup` section (a `- gtm:` line). It changes nothing in Tag Manager. Uses no credits.",
    inputSchema: setInput,
    outputSchema,
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(
    async (args: z.infer<z.ZodObject<typeof setInput>>, context) => {
      try {
        const container = await TagManagerService.setContainer(args, "mcp");
        return mcpResponse({
          text: `Saved ${container.publicId} ${container.name} as this project's Tag Manager container.`,
          meta: buildProjectMeta(context, args.projectId),
          structuredContent: { status: "ok" as const, container },
        });
      } catch (error) {
        return errorResponse(args, context, error);
      }
    },
  ),
};

export const getTagManagerSetupTool = {
  name: "get_tag_manager_setup",
  config: {
    title: "Get Tag Manager setup",
    description:
      "Read the live, published version of the project's Tag Manager container: tags (type, active or paused, firing triggers), triggers in plain English, and checks: whether a GA4 tag exists and sends to this project's GA4 property, conversion tags present, paused tags, tags with no trigger, form-submission or thank-you triggers, and workspace changes not yet published. Choose the container first with set_tag_manager_container. Read-only. Uses no credits.",
    inputSchema: projectInput,
    outputSchema,
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(async (args: ProjectArgs, context) => {
    try {
      const setup = await TagManagerService.getSetup(args.projectId);
      const text = [
        `Container ${setup.containerPath}: ${setup.tags.length} tag(s), ${setup.triggers.length} trigger(s).`,
        ...setup.tags.map(
          (t) =>
            `- ${t.name} [${t.kind}, ${t.status}] fires on: ${t.firingTriggers.join(", ") || "nothing"}`,
        ),
        "",
        setup.findings.length
          ? `Findings:\n${setup.findings.map((f) => `- ${f}`).join("\n")}`
          : "No problems found.",
      ].join("\n");
      return mcpResponse({
        text,
        meta: buildProjectMeta(context, args.projectId),
        structuredContent: { status: "ok" as const, ...setup },
      });
    } catch (error) {
      return errorResponse(args, context, error);
    }
  }),
};
