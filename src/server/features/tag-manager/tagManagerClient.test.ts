import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GA4_INTEGRATION } from "@/server/features/google/googleOAuth";
import type * as GoogleOAuthTypes from "@/server/features/google/googleOAuth";
import { createTagManagerClient } from "@/server/features/tag-manager/tagManagerClient";
import { TAG_MANAGER_RECONNECT_MESSAGE } from "@/server/features/tag-manager/tagManagerErrors";
import { GA4_DATA_SCOPE, TAG_MANAGER_SCOPE } from "@/shared/ga4";

const mocks = vi.hoisted(() => ({
  getGrantedScopes: vi.fn(),
  getGoogleAccessMode: vi.fn(),
  getGoogleAccessToken: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/server/features/tag-manager/tagManagerGrantRepository", () => ({
  TagManagerGrantRepository: { getGrantedScopes: mocks.getGrantedScopes },
}));
vi.mock("@/server/features/google/googleAccess", () => ({
  getGoogleAccessMode: mocks.getGoogleAccessMode,
}));
vi.mock("@/server/features/google/googleOAuth", async (importOriginal) => ({
  ...(await importOriginal<GoogleOAuthModule>()),
  getGoogleAccessToken: mocks.getGoogleAccessToken,
}));

type GoogleOAuthModule = typeof GoogleOAuthTypes;

const fetchMock = vi.fn();
const client = () =>
  createTagManagerClient({ userId: "user_1", ga4AccountId: "google_1" });

describe("Tag Manager permission", () => {
  beforeEach(() => {
    mocks.getGoogleAccessMode.mockResolvedValue("own_client");
    mocks.getGoogleAccessToken.mockResolvedValue("token");
    mocks.getGrantedScopes.mockResolvedValue([
      GA4_DATA_SCOPE,
      TAG_MANAGER_SCOPE,
    ]);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(Response.json({ account: [] }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("tells the user to reconnect Google Analytics when the grant lacks the permission", async () => {
    mocks.getGrantedScopes.mockResolvedValue([GA4_DATA_SCOPE]);

    await expect(client().listContainers()).rejects.toThrow(
      TAG_MANAGER_RECONNECT_MESSAGE,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives the same message behind the Every App gateway", async () => {
    mocks.getGoogleAccessMode.mockResolvedValue("gateway");

    await expect(client().listContainers()).rejects.toThrow(
      TAG_MANAGER_RECONNECT_MESSAGE,
    );
  });

  it("reads containers when the grant includes the permission", async () => {
    await expect(client().listContainers()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps Analytics as the only required permission, so existing GA4 grants still connect", () => {
    expect(GA4_INTEGRATION.requiredScope).toBe(GA4_DATA_SCOPE);
    expect(GA4_INTEGRATION.scopes).toContain(TAG_MANAGER_SCOPE);
  });
});
