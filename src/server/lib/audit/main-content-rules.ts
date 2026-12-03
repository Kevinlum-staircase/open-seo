// Tag, role and class rules for main-content.ts: what counts as the page's
// own text, and what is site furniture (specs/0020).

export const SKIPPED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "template",
  "head",
]);
export const HEADING_LEVELS: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};
// Elements a browser renders on their own line; they become line breaks.
export const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);
export const REGION_TAGS = new Set(["main", "article"]);
// Site furniture wherever it appears, even inside the article.
export const ALWAYS_FURNITURE_TAGS = new Set(["nav", "aside", "dialog"]);
export const ALWAYS_FURNITURE_ROLES = new Set([
  "navigation",
  "complementary",
  "dialog",
  "alertdialog",
]);
// An article's own <header>/<footer> holds its title and byline, so these tags
// only count as furniture outside the main region.
export const OUTER_FURNITURE_TAGS = new Set(["header", "footer"]);
export const OUTER_FURNITURE_ROLES = new Set([
  "banner",
  "contentinfo",
  "search",
]);
// Class or id words. Builders such as Wix put menus in plain divs, so the
// markup tags alone miss them.
export const OUTER_FURNITURE_WORDS =
  /(^|[^a-z])(nav|navbar|navigation|menu|megamenu|header|footer|sidebar|breadcrumbs?|cookie|consent|gdpr|banner|popup|modal|newsletter|skip-?link|widget)([^a-z]|$)/i;
export const ALWAYS_FURNITURE_WORDS =
  /(^|[^a-z])(cookie|consent|gdpr|popup|modal|share|sharing|social|related)([^a-z]|$)/i;

/** Reads `author`, `datePublished` and `dateModified` from a JSON-LD node. */
export function readJsonLd(
  node: unknown,
  found: { author?: string; published?: string; modified?: string },
) {
  if (Array.isArray(node)) {
    for (const child of node) readJsonLd(child, found);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const published: unknown = Reflect.get(node, "datePublished");
  const modified: unknown = Reflect.get(node, "dateModified");
  if (typeof published === "string") found.published ??= published;
  if (typeof modified === "string") found.modified ??= modified;
  const author: unknown = Reflect.get(node, "author");
  const authorNode: unknown = Array.isArray(author) ? author[0] : author;
  if (typeof authorNode === "string") found.author ??= authorNode;
  else if (typeof authorNode === "object" && authorNode !== null) {
    const name: unknown = Reflect.get(authorNode, "name");
    if (typeof name === "string") found.author ??= name;
  }
  readJsonLd(Reflect.get(node, "@graph"), found);
}
