import { z } from "zod";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import { createDataforseoClient } from "@/server/lib/dataforseo";
import type { SerpLiveItem } from "@/server/lib/dataforseo/serp";
import { normalizeDomainInput } from "@/server/lib/domainUtils";
import { AppError } from "@/server/lib/errors";
import { buildCacheKey } from "@/server/lib/r2-cache";
import { readMergedSerps } from "@/server/features/keywords/services/research/serpReads";
import { fetchPageHtml } from "@/server/lib/scrape";
import { stripTrackingParams } from "@/server/lib/trackingParams";
import {
  draftToHtml,
  extractPageOutline,
} from "@/server/features/draft-test/services/extractPageOutline";
import {
  DEFAULT_COMPETITOR_COUNT,
  MAX_DRAFT_CHARS,
  type DraftBenchmark,
  type DraftBenchmarkInput,
  type PageOutline,
} from "@/types/schemas/draftBenchmark";

type Detail = DraftBenchmarkInput["detail"];

const SERP_DEPTH = 10;
/** Hard ceiling per page, so one slow site can't stall the whole call. */
const PAGE_FETCH_TIMEOUT_MS = 15_000;

const paaItemsSchema = z.array(z.object({ title: z.string().nullish() }));

type PageRead =
  | { outline: PageOutline; unreadableReason: null }
  | { outline: null; unreadableReason: string };

/** Summary mode skips body text; the word count still covers the full page. */
function bodyBudget(detail: Detail): number | undefined {
  return detail === "summary" ? 0 : undefined;
}

async function readPageOutline(url: string, detail: Detail): Promise<PageRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), PAGE_FETCH_TIMEOUT_MS);
  });
  try {
    const html = await Promise.race([fetchPageHtml(url), timeout]);
    if (html === "timeout") return unreadable("timed out");
    if (html === null) {
      return unreadable("blocked, unreachable or returned an error");
    }
    const outline = extractPageOutline(html, bodyBudget(detail));
    if (outline.wordCount === 0) {
      return unreadable(
        "no readable text (likely built with JavaScript or bot-blocked)",
      );
    }
    return { outline, unreadableReason: null };
  } catch {
    return unreadable("could not be read");
  } finally {
    clearTimeout(timer);
  }
}

function unreadable(reason: string): PageRead {
  return { outline: null, unreadableReason: reason };
}

function present(values: (number | null)[]): number[] {
  return values.filter((value): value is number => value !== null);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  // eslint-disable-next-line unicorn/no-array-sort -- the TS lib target lacks toSorted, and this is our own copy
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isOurDomain(domain: string | null | undefined, ours: string | null) {
  if (!domain || !ours) return false;
  const host = domain.toLowerCase();
  return host === ours || host.endsWith(`.${ours}`);
}

function extractPeopleAlsoAsk(items: SerpLiveItem[]): string[] {
  const questions = items
    .filter((item) => item.type === "people_also_ask")
    .flatMap((item) => {
      const parsed = paaItemsSchema.safeParse(item.items);
      return parsed.success ? parsed.data.map((entry) => entry.title) : [];
    })
    .filter((title): title is string => Boolean(title));
  return [...new Set(questions)];
}

/**
 * The whole-site lookup target for a host. We use the root domain (no www):
 * DataForSEO counts a bare domain together with its subdomains, and checked
 * against real sites it returns the fuller figure, e.g. staircase.co.nz 101
 * vs www.staircase.co.nz 62, smproperty.co.nz 51 vs www.smproperty.co.nz 3.
 */
function siteTarget(host: string): string {
  return normalizeDomainInput(host, true);
}

type ReferringDomainCounts = Map<string, number | null>;

/**
 * Referring domains for the ranking pages and their whole sites, in one
 * Backlinks API request. Never throws: if the API isn't available on the
 * account or the call fails, the rest of the benchmark still returns and the
 * win check says why.
 */
async function lookupReferringDomains(
  client: ReturnType<typeof createDataforseoClient>,
  targets: string[],
): Promise<
  | { counts: ReferringDomainCounts; unavailableReason: null }
  | { counts: null; unavailableReason: string }
> {
  if (targets.length === 0) {
    return { counts: null, unavailableReason: "no ranking pages to look up" };
  }
  try {
    const items = await client.backlinks.bulkReferringDomains({ targets });
    return {
      counts: new Map(
        items.map((item) => [item.target, item.referring_domains ?? null]),
      ),
      unavailableReason: null,
    };
  } catch (error) {
    return {
      counts: null,
      unavailableReason:
        error instanceof Error ? error.message : "the lookup failed",
    };
  }
}

async function outlineOurPage(input: {
  draft?: string;
  ownUrl?: string;
  detail: Detail;
}): Promise<{ page: DraftBenchmark["draft"]; notes: string[] }> {
  const notes: string[] = [];
  // ownUrl wins over draft (documented on the tool).
  if (input.ownUrl) {
    const read = await readPageOutline(input.ownUrl, input.detail);
    if (read.unreadableReason) {
      notes.push(
        `Our page ${input.ownUrl} couldn't be read: ${read.unreadableReason}.`,
      );
    }
    return {
      page: { source: "ownUrl", url: input.ownUrl, ...read },
      notes,
    };
  }
  if (input.draft === undefined) return { page: null, notes };

  let draft = input.draft;
  if (draft.length > MAX_DRAFT_CHARS) {
    notes.push(
      `The draft was ${draft.length} characters; only the first ${MAX_DRAFT_CHARS} were analysed, so its word count and headings cover just that part.`,
    );
    draft = draft.slice(0, MAX_DRAFT_CHARS);
  }
  // Claude already holds the draft's text, so skip the body excerpt.
  const outline = extractPageOutline(draftToHtml(draft), 0);
  return {
    page: { source: "draft", url: null, outline, unreadableReason: null },
    notes,
  };
}

async function getBenchmark(input: {
  billing: BillingCustomerContext;
  projectDomain: string | null;
  keyword: string;
  locationCode: number;
  languageCode: string;
  draft?: string;
  ownUrl?: string;
  competitorCount?: number;
  detail: Detail;
}): Promise<DraftBenchmark> {
  // A project without a domain simply has nothing to exclude.
  const ours = input.projectDomain
    ? normalizeDomainInput(input.projectDomain, true)
    : null;
  const competitorCount = input.competitorCount ?? DEFAULT_COMPETITOR_COUNT;

  // Step 1: the search results. Google serves automated readers pages that
  // vary, so the shared SERP reader reads the query three times and merges
  // them (the same reads get_serp_results uses). The same query again within
  // 12 hours is answered from its receipt at no charge.
  const client = createDataforseoClient(input.billing);
  const query = {
    keyword: input.keyword,
    locationCode: input.locationCode,
    languageCode: input.languageCode,
    depth: SERP_DEPTH,
  };
  const [outcome] = await readMergedSerps(input.billing, [
    {
      query,
      receiptKey: await buildCacheKey("draft-benchmark:serp-reads", {
        organizationId: input.billing.organizationId,
        ...query,
        device: "desktop",
      }),
    },
  ]);
  if (outcome.status === "failed") throw outcome.error;
  if (outcome.status === "processing") {
    throw new AppError(
      "UPSTREAM_UNAVAILABLE",
      "The Google results are still being collected. Call again in about a minute to pick them up at no extra charge.",
    );
  }
  const items = outcome.items;

  const organic = items
    .filter((item) => item.type === "organic")
    .map((item) => ({
      position: item.rank_group ?? item.rank_absolute ?? null,
      domain: item.domain ?? null,
      url: item.url ?? null,
      title: item.title ?? null,
      isOurs: isOurDomain(item.domain, ours),
    }))
    .slice(0, SERP_DEPTH);

  // Step 2: our position. The first organic match is the best-ranked one.
  const ourResult = organic.find((result) => result.isOurs);

  // Steps 3 and 4: read the top competitor pages in parallel. Failures are
  // recorded per page and never fail the call.
  const competitorResults = organic
    .filter(
      (result): result is typeof result & { url: string } =>
        !result.isOurs && result.url !== null,
    )
    .slice(0, competitorCount);
  const lookupTargets = [
    ...new Set([
      ...organic.flatMap((result) =>
        result.url ? [stripTrackingParams(result.url)] : [],
      ),
      ...organic.flatMap((result) =>
        result.domain ? [siteTarget(result.domain)] : [],
      ),
      ...(ours ? [siteTarget(ours)] : []),
    ]),
  ];
  const [competitorReads, ourPage, authority] = await Promise.all([
    Promise.all(
      competitorResults.map(async (result) => ({
        position: result.position,
        domain: result.domain,
        url: result.url,
        ...(await readPageOutline(result.url, input.detail)),
      })),
    ),
    // Step 5: break our draft (or live page) down the same way.
    outlineOurPage(input),
    // Step 6a: referring domains for each ranking page and its whole site,
    // plus our own site, in one request.
    lookupReferringDomains(client, lookupTargets),
  ]);

  const pageReferringDomains = (url: string | null): number | null => {
    if (!url || !authority.counts) return null;
    const target = stripTrackingParams(url);
    return (
      authority.counts.get(target) ??
      authority.counts.get(
        target.endsWith("/") ? target.slice(0, -1) : `${target}/`,
      ) ??
      null
    );
  };
  const siteReferringDomains = (domain: string | null): number | null =>
    domain && authority.counts
      ? (authority.counts.get(siteTarget(domain)) ?? null)
      : null;
  const organicWithAuthority = organic.map((result) => ({
    ...result,
    siteReferringDomains: siteReferringDomains(result.domain),
    pageReferringDomains: pageReferringDomains(result.url),
  }));
  const competitors = competitorReads.map((competitor) => ({
    ...competitor,
    siteReferringDomains: siteReferringDomains(competitor.domain),
    pageReferringDomains: pageReferringDomains(competitor.url),
  }));

  // Step 6b: win check, computed in code. Whole-site figures are the main
  // measure; page-level counts are often incomplete for deep URLs.
  const siteCounts = present(competitors.map((c) => c.siteReferringDomains));
  const pageCounts = present(competitors.map((c) => c.pageReferringDomains));

  const notes = [...ourPage.notes];
  if (authority.unavailableReason !== null) {
    notes.push(
      `Authority data unavailable (${authority.unavailableReason}), so the win check can't compare backlinks. Everything else is unaffected.`,
    );
  }
  const unread = competitors.filter((competitor) => !competitor.outline);
  if (unread.length > 0) {
    notes.push(
      `${unread.length} of ${competitors.length} competitor pages couldn't be read, so the comparison is partial.`,
    );
  }
  if (input.ownUrl && input.draft !== undefined) {
    notes.push("Both ownUrl and draft were given; ownUrl was used.");
  }

  return {
    keyword: input.keyword,
    locationCode: input.locationCode,
    languageCode: input.languageCode,
    organicResults: organicWithAuthority,
    peopleAlsoAsk: extractPeopleAlsoAsk(items),
    serpFeatures: [...new Set(items.map((item) => item.type).filter(Boolean))],
    ourPosition: ourResult
      ? { position: ourResult.position, url: ourResult.url }
      : null,
    competitors: competitors.map((competitor) => ({
      position: competitor.position,
      domain: competitor.domain,
      url: competitor.url,
      siteReferringDomains: competitor.siteReferringDomains,
      pageReferringDomains: competitor.pageReferringDomains,
      outline: competitor.outline,
      unreadableReason: competitor.unreadableReason,
    })),
    draft: ourPage.page,
    winCheck: {
      available: authority.counts !== null,
      unavailableReason: authority.unavailableReason,
      competitorsWithData: siteCounts.length,
      medianReferringDomains: median(siteCounts),
      minReferringDomains: siteCounts.length ? Math.min(...siteCounts) : null,
      maxReferringDomains: siteCounts.length ? Math.max(...siteCounts) : null,
      ourSiteReferringDomains: ours ? siteReferringDomains(ours) : null,
      pageLevel: {
        competitorsWithData: pageCounts.length,
        median: median(pageCounts),
        min: pageCounts.length ? Math.min(...pageCounts) : null,
        max: pageCounts.length ? Math.max(...pageCounts) : null,
      },
    },
    notes,
  };
}

export const DraftBenchmarkService = { getBenchmark };
