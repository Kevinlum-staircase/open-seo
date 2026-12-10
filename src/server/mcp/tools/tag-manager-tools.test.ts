import { beforeEach, describe, expect, it, vi } from "vitest";
import { TagManagerError } from "@/server/features/tag-manager/tagManagerErrors";
import { TAG_MANAGER_RECONNECT_MESSAGE } from "@/server/features/tag-manager/tagManagerErrors";
import * as tools from "./tag-manager-tools";
import { makeToolContext, textContent } from "./tool-test-support";

const mocks = vi.hoisted(() => ({
  getSetup: vi.fn(),
  listContainers: vi.fn(),
  setContainer: vi.fn(),
  getProjectForOrganization: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/server/features/tag-manager/TagManagerService", () => ({
  TagManagerService: {
    getSetup: mocks.getSetup,
    listContainers: mocks.listContainers,
    setContainer: mocks.setContainer,
  },
}));
vi.mock("@/server/features/projects/services/ProjectService", () => ({
  ProjectService: {
    getProjectForOrganization: mocks.getProjectForOrganization,
  },
}));

const toolContext = makeToolContext();

describe("Tag Manager MCP tools", () => {
  beforeEach(() => {
    mocks.getProjectForOrganization.mockResolvedValue({ id: "project_1" });
  });

  it("says to reconnect Google Analytics when the Tag Manager permission is missing", async () => {
    mocks.listContainers.mockRejectedValue(
      new TagManagerError(
        "tag_manager_reconnect_required",
        TAG_MANAGER_RECONNECT_MESSAGE,
      ),
    );

    const result = await tools.listTagManagerContainersTool.handler(
      { projectId: "project_1" },
      toolContext,
    );

    expect(textContent(result)).toContain("Reconnect Google Analytics");
    expect(result.structuredContent).toMatchObject({
      status: "error",
      error: { code: "tag_manager_reconnect_required" },
    });
  });

  it("lists the setup findings from the analysis", async () => {
    mocks.getSetup.mockResolvedValue({
      containerPath: "accounts/1/containers/2",
      tags: [
        {
          name: "GA4",
          kind: "ga4",
          status: "paused",
          firingTriggers: [],
        },
      ],
      triggers: [],
      findings: ['Tag "GA4" is paused.'],
    });

    const result = await tools.getTagManagerSetupTool.handler(
      { projectId: "project_1" },
      toolContext,
    );

    expect(textContent(result)).toContain('Tag "GA4" is paused.');
  });

  it("saves the chosen container as the project's", async () => {
    mocks.setContainer.mockResolvedValue({ publicId: "GTM-ABC", name: "Site" });

    const result = await tools.setTagManagerContainerTool.handler(
      { projectId: "project_1", containerPath: "accounts/1/containers/2" },
      toolContext,
    );

    expect(mocks.setContainer).toHaveBeenCalledWith(
      { projectId: "project_1", containerPath: "accounts/1/containers/2" },
      "mcp",
    );
    expect(textContent(result)).toContain("GTM-ABC");
  });
});
