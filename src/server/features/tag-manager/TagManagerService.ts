/**
 * Read-only Tag Manager for a project (specs/0021). Needs the project's GA4
 * connection: Tag Manager rides on that Google grant.
 */
import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import { Ga4MeasurementHealthService } from "@/server/features/ga4/services/Ga4MeasurementHealthService";
import { analyzeTagManagerSetup } from "@/server/features/tag-manager/tagManagerAnalysis";
import { createTagManagerClient } from "@/server/features/tag-manager/tagManagerClient";
import { TagManagerError } from "@/server/features/tag-manager/tagManagerErrors";
import { TrackingSetupContext } from "@/server/features/tag-manager/trackingSetup";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import type { ContextAuthor } from "@/types/schemas/projectContext";

async function clientFor(projectId: string) {
  const connection = await Ga4ConnectionRepository.getByProjectId(projectId);
  if (!connection) {
    throw new Ga4ReportError(
      "ga4_not_connected",
      "Google Analytics is not connected for this project. Tag Manager uses that connection.",
    );
  }
  return createTagManagerClient({
    userId: connection.connectedByUserId,
    ga4AccountId: connection.ga4AccountId,
  });
}

async function listContainers(projectId: string) {
  const client = await clientFor(projectId);
  const [containers, selected] = await Promise.all([
    client.listContainers(),
    TrackingSetupContext.readContainerPath(projectId),
  ]);
  return {
    selectedPath: selected,
    containers: containers.map((container) => ({
      path: container.path,
      publicId: container.publicId,
      name: container.name,
      accountName: container.accountName,
      usageContext: container.usageContext,
      selected: container.path === selected,
    })),
  };
}

async function setContainer(
  input: { projectId: string; containerPath: string },
  author: ContextAuthor,
) {
  const { containers } = await listContainers(input.projectId);
  const container = containers.find((c) => c.path === input.containerPath);
  if (!container) {
    throw new TagManagerError(
      "tag_manager_no_container",
      "That container is not visible to the connected Google account. Call list_tag_manager_containers for the paths you can use.",
    );
  }
  await TrackingSetupContext.saveContainerPath(
    input.projectId,
    input.containerPath,
    author,
  );
  return container;
}

async function getSetup(projectId: string) {
  const containerPath = await TrackingSetupContext.readContainerPath(projectId);
  if (!containerPath) {
    throw new TagManagerError(
      "tag_manager_no_container",
      "No Tag Manager container is chosen for this project yet. Call list_tag_manager_containers, then set_tag_manager_container.",
    );
  }
  const client = await clientFor(projectId);
  const [version, workspaceChangeCount, streamIds] = await Promise.all([
    client.getLiveVersion(containerPath),
    client.countWorkspaceChanges(containerPath),
    propertyMeasurementIds(projectId),
  ]);
  return {
    containerPath,
    ...analyzeTagManagerSetup({
      version,
      workspaceChangeCount,
      propertyMeasurementIds: streamIds,
    }),
  };
}

/** Web stream measurement IDs of the project's GA4 property; null when unreadable. */
async function propertyMeasurementIds(
  projectId: string,
): Promise<string[] | null> {
  try {
    const health =
      await Ga4MeasurementHealthService.getMeasurementHealth(projectId);
    return health.webStreams.flatMap((stream) =>
      stream.measurementId ? [stream.measurementId] : [],
    );
  } catch {
    return null;
  }
}

export const TagManagerService = { listContainers, setContainer, getSetup };
