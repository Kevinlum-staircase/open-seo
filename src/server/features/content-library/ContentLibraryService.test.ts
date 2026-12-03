import { beforeEach, describe, expect, it, vi } from "vitest";

const r2 = vi.hoisted(() => {
  const files = new Map<string, string>();
  return {
    files,
    bucket: {
      put: (key: string, value: string) => {
        files.set(key, value);
        return Promise.resolve();
      },
      get: (key: string) =>
        Promise.resolve(
          files.has(key)
            ? { json: () => Promise.resolve(JSON.parse(files.get(key)!)) }
            : null,
        ),
      list: ({ prefix }: { prefix: string }) =>
        Promise.resolve({
          objects: [...files.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((key) => ({ key })),
          truncated: false,
        }),
    },
  };
});
vi.mock("cloudflare:workers", () => ({ env: { R2: r2.bucket } }));

const audits = vi.hoisted(() => ({
  completed: [] as Array<{
    id: string;
    status: string;
    startUrl: string;
    startedAt: number;
  }>,
}));
vi.mock("@/server/features/audit-search-check/auditSearchCheckQueries", () => ({
  AuditSearchCheckQueries: {
    getAudit: (_project: string, id: string) =>
      Promise.resolve(audits.completed.find((audit) => audit.id === id)),
    listCompletedAudits: () => Promise.resolve(audits.completed),
  },
}));

import { ContentLibraryService } from "@/server/features/content-library/ContentLibraryService";
import {
  writeContentBatch,
  writeContentLibraryIndexes,
  type LibraryPage,
} from "@/server/features/content-library/contentLibraryWriter";
import { extractMainContent } from "@/server/lib/audit/main-content";

const SITE = "https://www.staircase.co.nz";
const OLD = `${SITE}/post/who-pays-water-rates-tenant-or-landlord-nz`;
const NEW = `${SITE}/insights/who-pays-water-rates-tenant-or-landlord-auckland`;
const PROJECT = "project-1";
const AUDIT = "audit-1";

const filler =
  "Property investors weigh up rates, insurance, repairs and tenants every year. ".repeat(
    4,
  );

function article(url: string, title: string, body: string) {
  const html = `<body><div id="site-header"><a href="/">Home</a></div>
    <main><h1>${title}</h1><p>${filler}</p>${body}</main></body>`;
  return page(url, title, extractMainContent(html, url));
}

function page(
  url: string,
  title: string,
  content?: LibraryPage["content"],
  extra: Partial<LibraryPage> = {},
): LibraryPage {
  return {
    id: `id-${url.split("/").pop() || "home"}`,
    url,
    title,
    metaDescription: "",
    canonicalUrl: null,
    redirectUrl: null,
    statusCode: 200,
    wordCount: 100,
    content,
    ...extra,
  };
}

const PAGES: LibraryPage[] = [
  article(`${SITE}/home-equity`, "Home equity", "<p>Using equity to buy.</p>"),
  article(
    `${SITE}/insights/chattels-list-in-nz`,
    "Chattels list in NZ",
    '<p>Chattels and bright-line. See <a href="/home-equity">home equity</a>.</p>',
  ),
  // The old address, which redirects to the new article.
  page(OLD, "", undefined, { statusCode: 301, redirectUrl: NEW }),
  article(NEW, "Who pays water rates", "<p>Tenant or landlord.</p>"),
  article(
    `${SITE}/insights/rental-yields`,
    "Rental yields",
    // Three spellings of the old address, and a mention of water rates.
    `<p>Water rates matter. <a href="/post/who-pays-water-rates-tenant-or-landlord-nz">who pays</a>
       <a href="http://staircase.co.nz/post/who-pays-water-rates-tenant-or-landlord-nz/">again</a></p>`,
  ),
  article(
    `${SITE}/insights/tenancy-basics`,
    "Tenancy basics",
    '<p>Water rates are usually the tenant\'s. <a href="/insights/who-pays-water-rates-tenant-or-landlord-auckland">read more</a></p>',
  ),
  article(
    `${SITE}/insights/landlord-guide`,
    "Landlord guide",
    "<p>Your water rates bill and 2025 changes, but no link.</p>",
  ),
];

const scope = { projectId: PROJECT, projectDomain: "staircase.co.nz" };

beforeEach(async () => {
  r2.files.clear();
  audits.completed = [
    { id: AUDIT, status: "completed", startUrl: `${SITE}/`, startedAt: 1 },
  ];
  await writeContentBatch({ projectId: PROJECT, auditId: AUDIT, pages: PAGES });
  await writeContentLibraryIndexes({ projectId: PROJECT, auditId: AUDIT });
});

describe("content library", () => {
  it("rewrites the same files when a persist step is retried", async () => {
    const keys = [...r2.files.keys()];
    keys.sort((a, b) => a.localeCompare(b));
    await writeContentBatch({
      projectId: PROJECT,
      auditId: AUDIT,
      pages: PAGES,
    });
    await writeContentLibraryIndexes({ projectId: PROJECT, auditId: AUDIT });
    const after = [...r2.files.keys()];
    after.sort((a, b) => a.localeCompare(b));
    expect(after).toEqual(keys);
    expect(keys.filter((key) => key.includes("/links/"))).toHaveLength(1);
  });

  it("find_internal_links finds links to the old address in every spelling, and to a redirect's old URL", async () => {
    const toOld = await ContentLibraryService.findInternalLinks({
      ...scope,
      url: "/post/who-pays-water-rates-tenant-or-landlord-nz",
    });
    expect(toOld.links.map((l) => l.url)).toEqual([
      `${SITE}/insights/rental-yields`,
      `${SITE}/insights/rental-yields`,
    ]);
    expect(toOld.counts.inContent).toBe(2);

    const toNew = await ContentLibraryService.findInternalLinks({
      ...scope,
      url: NEW,
    });
    const pages = toNew.links.map(
      (l) => `${l.url.split("/").pop()}:${l.variantOf ?? "exact"}`,
    );
    expect(pages).toContain("tenancy-basics:exact");
    expect(pages).toContain("rental-yields:redirects to it");
  });

  it("search_site_content leaves out pages that already link to the target and flags the rest", async () => {
    const all = await ContentLibraryService.searchSiteContent({
      ...scope,
      query: "water rates",
    });
    const names = all.pages.map((p) => p.url.slice(p.url.lastIndexOf("/") + 1));
    names.sort((a, b) => a.localeCompare(b));
    expect(names).toEqual([
      "landlord-guide",
      "rental-yields",
      "tenancy-basics",
      "who-pays-water-rates-tenant-or-landlord-auckland",
    ]);

    const missing = await ContentLibraryService.searchSiteContent({
      ...scope,
      query: "water rates",
      notLinkingTo: NEW,
    });
    expect(missing.pages.map((p) => p.url.split("/").pop())).toEqual([
      "landlord-guide",
    ]);
    expect(missing.pages[0].linksToTarget).toBe("no");
    expect(missing.excludedAlreadyLinking).toBe(2);
    expect(missing.pages[0].snippets[0]).toMatch(/water rates bill/i);
  });

  it("get_page_content returns the text, headings and who links in and out", async () => {
    const result = await ContentLibraryService.getPageContent({
      ...scope,
      url: `${SITE}/home-equity/`,
    });
    expect(result.page?.headings).toEqual([{ level: 1, text: "Home equity" }]);
    expect(result.page?.inbound).toEqual([
      expect.objectContaining({
        url: `${SITE}/insights/chattels-list-in-nz`,
        anchor: "home equity",
        inContent: true,
      }),
    ]);
  });

  it("caps rows and reports the totals", async () => {
    const result = await ContentLibraryService.findInternalLinks({
      ...scope,
      url: OLD,
      limit: 1,
    });
    expect(result.links).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(result.counts.inContent).toBe(2);
  });

  it("says so when an audit has no library", async () => {
    r2.files.clear();
    const result = await ContentLibraryService.searchSiteContent({
      ...scope,
      query: "water rates",
    });
    expect(result.pages).toEqual([]);
    expect(result.notes.join(" ")).toMatch(/no content library/);
  });
});
