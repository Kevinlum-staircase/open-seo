import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrackingSetupContext } from "@/server/features/tag-manager/trackingSetup";

const mocks = vi.hoisted(() => ({
  getProjectContext: vi.fn(),
  applyContextUpdates: vi.fn(),
}));

vi.mock(
  "@/server/features/project-context/services/ProjectContextService",
  () => ({
    ProjectContextService: {
      getProjectContext: mocks.getProjectContext,
      applyContextUpdates: mocks.applyContextUpdates,
    },
  }),
);

function withSection(content: string | null) {
  mocks.getProjectContext.mockResolvedValue({
    customSections:
      content === null ? [] : [{ slug: "tracking-setup", content }],
  });
}

describe("tracking-setup Project Context section", () => {
  beforeEach(() => withSection(null));

  it("reads the container from the gtm line, ignoring other lines", async () => {
    withSection(
      "Notes about tracking\n- gtm: accounts/1/containers/22\n- other: x",
    );

    await expect(TrackingSetupContext.readContainerPath("p1")).resolves.toBe(
      "accounts/1/containers/22",
    );
  });

  it("reads nothing when the section is missing or has no gtm line", async () => {
    await expect(
      TrackingSetupContext.readContainerPath("p1"),
    ).resolves.toBeNull();
  });

  it("writes the gtm line, replacing an old one and keeping the rest", async () => {
    withSection("- gtm: accounts/1/containers/22\n- other: x");

    await TrackingSetupContext.saveContainerPath(
      "p1",
      "accounts/1/containers/33",
      "mcp",
    );

    expect(mocks.applyContextUpdates).toHaveBeenCalledWith(
      "p1",
      [
        {
          customSection: "tracking-setup",
          title: "Tracking setup",
          content: "- gtm: accounts/1/containers/33\n- other: x",
        },
      ],
      "mcp",
    );
  });
});
