/** Better Auth provider ID for the dedicated Google Analytics grant. */
export const GA4_OAUTH_PROVIDER_ID = "google-analytics";

export const GA4_DATA_SCOPE =
  "https://www.googleapis.com/auth/analytics.readonly";

// Fork change (specs/0021): optional read-only Tag Manager permission. It is
// requested with the Analytics grant, but `requiredScope` stays Analytics
// only, so a grant that skips it (or predates it) keeps working.
export const TAG_MANAGER_SCOPE =
  "https://www.googleapis.com/auth/tagmanager.readonly";

export const GA4_OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  GA4_DATA_SCOPE,
  TAG_MANAGER_SCOPE,
] as const;

export const GA4_SELF_HOSTED_SETUP_DOCS_URL =
  "https://github.com/every-app/open-seo/blob/main/docs/SELF_HOSTING_GOOGLE_ANALYTICS.md";
