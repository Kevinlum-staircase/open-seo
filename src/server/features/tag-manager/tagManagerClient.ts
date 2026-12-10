/**
 * Read-only Google Tag Manager API v2 client (specs/0021). It rides on the
 * Google Analytics grant: the same token, used only when that grant includes
 * the optional Tag Manager permission.
 */
import { z } from "zod";
import { getGoogleAccessMode } from "@/server/features/google/googleAccess";
import { getGoogleAccessToken } from "@/server/features/google/googleOAuth";
import {
  TAG_MANAGER_RECONNECT_MESSAGE,
  TagManagerError,
} from "@/server/features/tag-manager/tagManagerErrors";
import { TagManagerGrantRepository } from "@/server/features/tag-manager/tagManagerGrantRepository";
import { GA4_OAUTH_PROVIDER_ID, TAG_MANAGER_SCOPE } from "@/shared/ga4";

const API_BASE = "https://tagmanager.googleapis.com/tagmanager/v2";
const TIMEOUT_MS = 15_000;
// Bounds on how much of an account the tools will walk in one call.
const MAX_PAGES = 5;
const MAX_WORKSPACES = 5;

const parameterSchema = z
  .object({ key: z.string().optional(), value: z.string().optional() })
  .passthrough();

const tagSchema = z.object({
  tagId: z.string().optional(),
  name: z.string().default(""),
  type: z.string().default(""),
  paused: z.boolean().optional(),
  parameter: z.array(parameterSchema).default([]),
  firingTriggerId: z.array(z.string()).default([]),
});

const conditionSchema = z.object({
  type: z.string().default(""),
  parameter: z.array(parameterSchema).default([]),
});

const triggerSchema = z.object({
  triggerId: z.string().optional(),
  name: z.string().default(""),
  type: z.string().default(""),
  filter: z.array(conditionSchema).default([]),
  customEventFilter: z.array(conditionSchema).default([]),
  autoEventFilter: z.array(conditionSchema).default([]),
});

const liveVersionSchema = z.object({
  containerVersionId: z.string().optional(),
  name: z.string().optional(),
  tag: z.array(tagSchema).default([]),
  trigger: z.array(triggerSchema).default([]),
});

const containerSchema = z.object({
  path: z.string(),
  accountId: z.string(),
  containerId: z.string(),
  name: z.string().default(""),
  publicId: z.string().default(""),
  usageContext: z.array(z.string()).default([]),
});

export type TagManagerTag = z.infer<typeof tagSchema>;
export type TagManagerTrigger = z.infer<typeof triggerSchema>;
export type TagManagerCondition = z.infer<typeof conditionSchema>;
export type TagManagerLiveVersion = z.infer<typeof liveVersionSchema>;
type TagManagerContainer = z.infer<typeof containerSchema> & {
  accountName: string;
};

/** The grant must include the Tag Manager permission, and not be gateway-held. */
async function assertTagManagerGranted(input: {
  userId: string;
  ga4AccountId: string;
}) {
  // Behind the Every App gateway the grant never carries the permission.
  if ((await getGoogleAccessMode()) === "gateway") {
    throw new TagManagerError(
      "tag_manager_reconnect_required",
      TAG_MANAGER_RECONNECT_MESSAGE,
    );
  }
  const granted = await TagManagerGrantRepository.getGrantedScopes(input);
  if (!granted.includes(TAG_MANAGER_SCOPE)) {
    throw new TagManagerError(
      "tag_manager_reconnect_required",
      TAG_MANAGER_RECONNECT_MESSAGE,
    );
  }
}

export function createTagManagerClient(opts: {
  userId: string;
  ga4AccountId: string;
}) {
  let token: Promise<string> | undefined;
  const accessToken = () =>
    (token ??= (async () => {
      await assertTagManagerGranted(opts);
      try {
        return await getGoogleAccessToken({
          providerId: GA4_OAUTH_PROVIDER_ID,
          userId: opts.userId,
          accountId: opts.ga4AccountId,
        });
      } catch {
        throw new TagManagerError(
          "tag_manager_reconnect_required",
          TAG_MANAGER_RECONNECT_MESSAGE,
        );
      }
    })());

  /** GET a Tag Manager path; a 404 returns null for callers that expect it. */
  async function get(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/${path}`, {
        headers: { Authorization: `Bearer ${await accessToken()}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof TagManagerError) throw error;
      throw new TagManagerError(
        "tag_manager_unavailable",
        "Google Tag Manager is temporarily unavailable.",
      );
    }
    if (response.status === 404) return null;
    if (response.status === 401) {
      throw new TagManagerError(
        "tag_manager_reconnect_required",
        TAG_MANAGER_RECONNECT_MESSAGE,
      );
    }
    if (response.status === 403) {
      const body = await response.text();
      // Google names the disabled API in the 403 body.
      if (/has not been used|is disabled|accessNotConfigured/i.test(body)) {
        throw new TagManagerError(
          "tag_manager_api_disabled",
          "The Tag Manager API is not enabled in OpenSEO's Google Cloud project. Enable it at https://console.cloud.google.com/apis/library/tagmanager.googleapis.com and try again.",
        );
      }
      throw new TagManagerError(
        "tag_manager_access_denied",
        "Google Tag Manager denied access. The connected Google account may not have access to that container.",
      );
    }
    if (!response.ok) {
      throw new TagManagerError(
        "tag_manager_unavailable",
        `Google Tag Manager returned an error (${response.status}).`,
      );
    }
    return response.json();
  }

  async function getAllPages<T>(
    path: string,
    listKey: string,
    item: z.ZodType<T>,
  ): Promise<T[]> {
    const items: T[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = pageToken
        ? `${path}?pageToken=${encodeURIComponent(pageToken)}`
        : path;
      const data = z
        .object({ nextPageToken: z.string().optional() })
        .catchall(z.unknown())
        .parse((await get(url)) ?? {});
      items.push(...z.array(item).parse(data[listKey] ?? []));
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
    return items;
  }

  return {
    async listContainers(): Promise<TagManagerContainer[]> {
      const accounts = await getAllPages(
        "accounts",
        "account",
        z.object({ path: z.string(), name: z.string().default("") }),
      );
      const containers: TagManagerContainer[] = [];
      for (const tmAccount of accounts) {
        const rows = await getAllPages(
          `${tmAccount.path}/containers`,
          "container",
          containerSchema,
        );
        containers.push(
          ...rows.map((row) => ({ ...row, accountName: tmAccount.name })),
        );
      }
      return containers;
    },

    /** The published version, or null when the container was never published. */
    async getLiveVersion(
      containerPath: string,
    ): Promise<TagManagerLiveVersion | null> {
      const data = await get(`${containerPath}/versions:live`);
      return data === null ? null : liveVersionSchema.parse(data);
    },

    /**
     * How many entities differ from their base version across the container's
     * workspaces (workspaces.getStatus). Null when the container is gone.
     */
    async countWorkspaceChanges(containerPath: string): Promise<number> {
      const workspaces = await getAllPages(
        `${containerPath}/workspaces`,
        "workspace",
        z.object({ path: z.string() }),
      );
      let changes = 0;
      for (const workspace of workspaces.slice(0, MAX_WORKSPACES)) {
        const status = z
          .object({ workspaceChange: z.array(z.unknown()).default([]) })
          .parse((await get(`${workspace.path}/status`)) ?? {});
        changes += status.workspaceChange.length;
      }
      return changes;
    },
  };
}
