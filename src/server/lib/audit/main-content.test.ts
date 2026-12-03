import { describe, expect, it } from "vitest";
import { extractMainContent } from "@/server/lib/audit/main-content";

const URL = "https://www.staircase.co.nz/insights/chattels-list-in-nz";
const ARTICLE_TEXT =
  "Chattels are the movable items that sell with a rental property, like the oven, blinds and heat pumps. " +
  "Listing them properly in the sale agreement avoids disputes at settlement and keeps your depreciation claims clean.";

// A Wix-style page: the menu and footer are plain divs, not <nav>/<footer>.
const WIX_PAGE = `
<html><head><title>Chattels list in NZ</title>
<meta name="author" content="Jan">
<script type="application/ld+json">{"@type":"Article","datePublished":"2025-03-01","dateModified":"2026-01-10"}</script>
</head><body>
<div id="SITE_HEADER"><div class="menu">
  <a href="/">Home</a><a href="/home-equity">Home equity</a><a href="/insights">Insights</a>
</div></div>
<div class="cookie-banner">We use cookies. <a href="/cookies">Cookie policy</a></div>
<main id="PAGES_CONTAINER"><div>
  <h1>Chattels list in NZ</h1>
  <p>${ARTICLE_TEXT}</p>
  <h2>What counts as a chattel</h2>
  <p>Read our <a href="/home-equity">home equity guide</a> or <a href="https://other.example/x">another site</a>.</p>
  <img src="/oven.jpg" alt="An oven">
</div></main>
<div id="SITE_FOOTER"><a href="/privacy">Privacy</a><a href="/home-equity">Home equity</a></div>
</body></html>`;

describe("extractMainContent", () => {
  it("keeps the article and drops the menu, footer and cookie banner", () => {
    const content = extractMainContent(WIX_PAGE, URL);
    expect(content.headings).toEqual([
      { level: 1, text: "Chattels list in NZ" },
      { level: 2, text: "What counts as a chattel" },
    ]);
    expect(content.text).toContain("Chattels are the movable items");
    expect(content.text).not.toMatch(/Privacy|Insights|cookies/);
    expect(content.images).toEqual([
      { src: "https://www.staircase.co.nz/oven.jpg", alt: "An oven" },
    ]);
    expect(content.author).toBe("Jan");
    expect(content.publishedAt).toBe("2025-03-01");
    expect(content.modifiedAt).toBe("2026-01-10");
  });

  it("marks article links in-content and menu and footer links not, keeping the article's anchor", () => {
    const { links } = extractMainContent(WIX_PAGE, URL);
    const byTarget = Object.fromEntries(
      links.map((link) => [link.targetUrl, link]),
    );
    // Linked in the menu first and in the article: the article link wins.
    expect(byTarget["https://www.staircase.co.nz/home-equity"]).toMatchObject({
      inContent: true,
      anchor: "home equity guide",
    });
    expect(byTarget["https://www.staircase.co.nz/insights"].inContent).toBe(
      false,
    );
    expect(byTarget["https://www.staircase.co.nz/privacy"].inContent).toBe(
      false,
    );
    // Only internal links are kept.
    expect(Object.keys(byTarget)).not.toContain("https://other.example/x");
  });

  it("keeps an article's own header, and uses the page body when there is no <main>", () => {
    const html = `<body><nav><a href="/menu">Menu</a></nav>
      <article><header><h1>Bright-line test</h1></header>
      <p>${ARTICLE_TEXT}</p><p>See <a href="/home-equity">equity</a>.</p></article></body>`;
    const content = extractMainContent(html, URL);
    expect(content.headings).toEqual([{ level: 1, text: "Bright-line test" }]);
    expect(
      content.links.find((l) => l.targetUrl.endsWith("/menu"))?.inContent,
    ).toBe(false);
    expect(
      content.links.find((l) => l.targetUrl.endsWith("/home-equity"))
        ?.inContent,
    ).toBe(true);

    const bare = extractMainContent(
      `<body><div id="site-header"><a href="/menu">Menu</a></div><div><p>${ARTICLE_TEXT}</p></div></body>`,
      URL,
    );
    expect(bare.text).toContain("Chattels are");
    expect(bare.text).not.toContain("Menu");
  });
});
