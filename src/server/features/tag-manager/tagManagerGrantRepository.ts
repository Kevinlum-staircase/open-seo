import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { account } from "@/db/schema";
import { GA4_OAUTH_PROVIDER_ID } from "@/shared/ga4";

/**
 * The permissions Google granted on a Google Analytics grant, as stored by
 * the OAuth callback (comma-joined). Empty when there is no such grant.
 */
async function getGrantedScopes(input: {
  userId: string;
  ga4AccountId: string;
}): Promise<string[]> {
  const [grant] = await db
    .select({ scope: account.scope })
    .from(account)
    .where(
      and(
        eq(account.userId, input.userId),
        eq(account.providerId, GA4_OAUTH_PROVIDER_ID),
        eq(account.accountId, input.ga4AccountId),
      ),
    )
    .limit(1);
  return (grant?.scope ?? "").split(/[,\s]+/).filter(Boolean);
}

export const TagManagerGrantRepository = { getGrantedScopes };
