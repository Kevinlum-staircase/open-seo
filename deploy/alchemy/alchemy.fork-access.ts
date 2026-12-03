// FORK-ONLY: the Cloudflare Access settings this deployment keeps on the
// dashboard that upstream's alchemy.access.ts does not set. Alchemy updates the
// Access application on every deploy, so anything left out of the config can
// be reset, and these include the redirect URIs the Claude connector needs.
//
// Each value can be overridden with an env var in .env.selfhost; the defaults
// are what the live "open-seo selfhost" application has today. Kept in its own
// file, with a single call from emailAccessGate, so upstream merges rarely
// conflict. Only applied when Managed OAuth is on.

import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

const text = (name: string, fallback: string) =>
  Config.string(name).pipe(
    Config.withDefault(""),
    Effect.map((value) => value.trim() || fallback),
  );

export const forkAccessSettings = Effect.gen(function* () {
  // How long an Access login lasts before signing in again.
  const sessionDuration = yield* text("ACCESS_SESSION_DURATION", "24h");
  // How long an MCP client's authorization lasts (720h = 1 month).
  const grantSessionDuration = yield* text(
    "ACCESS_OAUTH_GRANT_SESSION_DURATION",
    "720h",
  );
  // Redirect URIs MCP clients may register: the Claude connector callbacks.
  // Comma-separated.
  const allowedUris = (yield* text(
    "ACCESS_OAUTH_REDIRECT_URIS",
    "https://claude.ai/api/mcp/auth_callback,https://claude.com/api/mcp/auth_callback",
  ))
    .split(",")
    .map((uri) => uri.trim())
    .filter(Boolean);
  return { sessionDuration, grantSessionDuration, allowedUris };
});
