/**
 * The project's chosen Tag Manager container, kept in Project Context as the
 * custom section `tracking-setup` with one line per setting (specs/0021):
 *
 *   - gtm: accounts/123/containers/456
 *
 * Same convention as `deliberately-noindexed`. Other lines are left alone.
 */
import { ProjectContextService } from "@/server/features/project-context/services/ProjectContextService";
import type { ContextAuthor } from "@/types/schemas/projectContext";

const TRACKING_SETUP_SLUG = "tracking-setup";
const GTM_LINE = /^\s*-\s*gtm:\s*(accounts\/\d+\/containers\/\d+)\s*$/;

/** The container path on the section's `- gtm:` line, if there is one. */
function parseGtmContainer(content: string | null | undefined): string | null {
  for (const line of (content ?? "").split(/\r?\n/)) {
    const match = GTM_LINE.exec(line);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** The section text with its `- gtm:` line set to `containerPath`. */
function withGtmContainer(
  content: string | null | undefined,
  containerPath: string,
): string {
  const kept = (content ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !GTM_LINE.test(line));
  return [`- gtm: ${containerPath}`, ...kept].join("\n");
}

async function readContainerPath(projectId: string): Promise<string | null> {
  const context = await ProjectContextService.getProjectContext(projectId);
  const section = context.customSections.find(
    (custom) => custom.slug === TRACKING_SETUP_SLUG,
  );
  return parseGtmContainer(section?.content);
}

async function saveContainerPath(
  projectId: string,
  containerPath: string,
  author: ContextAuthor,
): Promise<void> {
  const context = await ProjectContextService.getProjectContext(projectId);
  const section = context.customSections.find(
    (custom) => custom.slug === TRACKING_SETUP_SLUG,
  );
  await ProjectContextService.applyContextUpdates(
    projectId,
    [
      {
        customSection: TRACKING_SETUP_SLUG,
        title: "Tracking setup",
        content: withGtmContainer(section?.content, containerPath),
      },
    ],
    author,
  );
}

export const TrackingSetupContext = { readContainerPath, saveContainerPath };
