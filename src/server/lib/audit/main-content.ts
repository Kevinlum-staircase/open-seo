/**
 * Pulls a page's main content out of its HTML for the content library: the
 * headings and text of the article without menus, header, footer, sidebars and
 * cookie banners, plus every internal link marked in-content or site-wide.
 *
 * A separate pass from `analyzeHtml` on purpose. The audit's analyzer keeps
 * one link per target (a menu link would hide the same link in the article)
 * and changing it risks the audit engine's memory limits. Like the analyzer,
 * this is a token stream with capped collections, so nothing grows with the
 * size of the page. Callers import it dynamically to keep the parser out of
 * the worker's startup graph.
 */
import { Parser } from "htmlparser2";
import {
  ALWAYS_FURNITURE_ROLES,
  ALWAYS_FURNITURE_TAGS,
  ALWAYS_FURNITURE_WORDS,
  BLOCK_TAGS,
  HEADING_LEVELS,
  OUTER_FURNITURE_ROLES,
  OUTER_FURNITURE_TAGS,
  OUTER_FURNITURE_WORDS,
  readJsonLd,
  REGION_TAGS,
  SKIPPED_TAGS,
} from "@/server/lib/audit/main-content-rules";
import { canonicalUrlKey, normalizeUrl } from "@/server/lib/audit/url-utils";

/** Stored text per page. Longer pages are cut and marked truncated. */
const MAX_CONTENT_TEXT_CHARS = 200_000;
const MAX_HEADINGS = 300;
const MAX_HEADING_CHARS = 300;
const MAX_ANCHOR_CHARS = 200;
const MAX_LINKS = 1_000;
const MAX_IMAGES = 200;
const MAX_JSON_LD_CHARS = 200_000;
// Less than this much text inside <main>/<article> means the region is just a
// wrapper (a lone widget), so the rest of the page is used instead.
const MIN_REGION_CHARS = 200;

export interface ContentHeading {
  level: number;
  text: string;
}
export interface ContentImage {
  src: string;
  alt: string | null;
}
export interface ContentLink {
  targetUrl: string;
  anchor: string | null;
  isNofollow: boolean;
  /** Inside the main content, not in navigation, header, footer or sidebar. */
  inContent: boolean;
}
export interface MainContent {
  headings: ContentHeading[];
  text: string;
  truncated: boolean;
  author: string | null;
  publishedAt: string | null;
  modifiedAt: string | null;
  images: ContentImage[];
  links: ContentLink[];
}

/**
 * Whether a link stays on the page's site. Unlike the audit's own check, a
 * link to the www, non-www or http spelling of the same site counts, because
 * the library exists to find links to those variants.
 */
function isSameSite(url: string, pageUrl: string): boolean {
  try {
    return (
      new URL(canonicalUrlKey(url)).host ===
      new URL(canonicalUrlKey(pageUrl)).host
    );
  } catch {
    return false;
  }
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

interface Scope {
  tag: string;
  open: number;
}

/** Tracks one kind of element (furniture, main region) across nesting. */
function enter(stack: Scope[], tag: string) {
  const top = stack.at(-1);
  if (top?.tag === tag) top.open += 1;
  else stack.push({ tag, open: 1 });
}
function leave(stack: Scope[], tag: string) {
  const top = stack.at(-1);
  if (top?.tag !== tag) return;
  top.open -= 1;
  if (top.open === 0) stack.pop();
}

interface RawLink {
  anchorInRegion: string | null;
  anchorAny: string | null;
  inRegion: boolean;
  outsideFurniture: boolean;
  isNofollow: boolean;
}

export function extractMainContent(html: string, pageUrl: string): MainContent {
  const furniture: Scope[] = [];
  const region: Scope[] = [];
  let skipDepth = 0;
  let jsonLdParts: string[] | null = null;
  let jsonLdChars = 0;
  const jsonLdDocs: string[] = [];

  // Two text streams: inside <main>/<article>, and everything outside
  // furniture. The region wins when it holds a real amount of text.
  const regionParts: string[] = [];
  const bodyParts: string[] = [];
  let regionChars = 0;
  let bodyChars = 0;
  let regionTruncated = false;
  let bodyTruncated = false;

  const headings: Array<ContentHeading & { inRegion: boolean }> = [];
  let openHeading: {
    level: number;
    parts: string[];
    inRegion: boolean;
  } | null = null;
  const images: Array<ContentImage & { inRegion: boolean }> = [];
  const links = new Map<string, RawLink>();
  let openAnchor: {
    href: string;
    nofollow: boolean;
    parts: string[];
    inRegion: boolean;
    outsideFurniture: boolean;
  } | null = null;

  let author: string | null = null;
  let publishedAt: string | null = null;
  let modifiedAt: string | null = null;

  const addText = (text: string) => {
    if (skipDepth > 0 || furniture.length > 0) return;
    if (bodyChars < MAX_CONTENT_TEXT_CHARS) {
      bodyParts.push(text);
      bodyChars += text.length;
    } else bodyTruncated = true;
    if (region.length === 0) return;
    if (regionChars < MAX_CONTENT_TEXT_CHARS) {
      regionParts.push(text);
      regionChars += text.length;
    } else regionTruncated = true;
  };

  const closeAnchor = () => {
    if (!openAnchor) return;
    const anchor = openAnchor;
    openAnchor = null;
    const resolved = normalizeUrl(anchor.href, pageUrl);
    if (!resolved || !isSameSite(resolved, pageUrl)) return;
    const text =
      collapse(anchor.parts.join("")).slice(0, MAX_ANCHOR_CHARS) || null;
    let entry = links.get(resolved);
    if (!entry) {
      if (links.size >= MAX_LINKS) return;
      entry = {
        anchorInRegion: null,
        anchorAny: null,
        inRegion: false,
        outsideFurniture: false,
        isNofollow: anchor.nofollow,
      };
      links.set(resolved, entry);
    }
    entry.anchorAny ??= text;
    if (anchor.inRegion && anchor.outsideFurniture) {
      entry.inRegion = true;
      entry.anchorInRegion ??= text;
      // A followed in-content link beats a nofollowed menu link.
      entry.isNofollow = anchor.nofollow;
    }
    if (anchor.outsideFurniture) entry.outsideFurniture = true;
  };

  const readMeta = (attribs: Record<string, string>) => {
    const content = attribs["content"]?.trim();
    if (!content) return;
    const key = (
      attribs["name"] ??
      attribs["property"] ??
      attribs["itemprop"] ??
      ""
    ).toLowerCase();
    if (key === "author") author ??= content;
    else if (key === "article:author" && !content.startsWith("http")) {
      author ??= content;
    } else if (key === "article:published_time" || key === "datepublished") {
      publishedAt ??= content;
    } else if (
      key === "article:modified_time" ||
      key === "og:updated_time" ||
      key === "datemodified"
    ) {
      modifiedAt ??= content;
    }
  };

  const isFurniture = (name: string, attribs: Record<string, string>) => {
    const role = attribs["role"]?.toLowerCase() ?? "";
    if (ALWAYS_FURNITURE_TAGS.has(name) || ALWAYS_FURNITURE_ROLES.has(role)) {
      return true;
    }
    const words = `${attribs["class"] ?? ""} ${attribs["id"] ?? ""}`;
    if (words.trim() && ALWAYS_FURNITURE_WORDS.test(words)) return true;
    if (region.length > 0) return false;
    return (
      OUTER_FURNITURE_TAGS.has(name) ||
      OUTER_FURNITURE_ROLES.has(role) ||
      (words.trim() !== "" && OUTER_FURNITURE_WORDS.test(words))
    );
  };

  const parser = new Parser({
    onopentag(name, attribs) {
      // Metadata lives in <head>, which is otherwise skipped.
      if (name === "meta") {
        readMeta(attribs);
        return;
      }
      // A <body> ends a <head> that was never closed.
      if (name === "body") skipDepth = 0;
      if (SKIPPED_TAGS.has(name)) {
        skipDepth += 1;
        if (
          name === "script" &&
          attribs["type"]?.toLowerCase() === "application/ld+json"
        ) {
          jsonLdParts = [];
          jsonLdChars = 0;
        }
        return;
      }
      if (skipDepth > 0) return;
      if (name === "time" && attribs["datetime"]) {
        const prop = attribs["itemprop"]?.toLowerCase();
        if (prop === "datepublished") publishedAt ??= attribs["datetime"];
        else if (prop === "datemodified") modifiedAt ??= attribs["datetime"];
      }

      // Furniture and region tracking use the tag the element opened with.
      const regionTag =
        REGION_TAGS.has(name) || attribs["role"]?.toLowerCase() === "main";
      const outer = furniture.at(-1);
      if (outer) {
        // Inside furniture only same-named elements need counting.
        if (outer.tag === name) outer.open += 1;
      } else if (isFurniture(name, attribs)) {
        enter(furniture, name);
      }
      if (regionTag && furniture.length === 0) enter(region, name);

      if (BLOCK_TAGS.has(name)) addText("\n");

      const level = HEADING_LEVELS[name];
      if (level !== undefined && furniture.length === 0) {
        openHeading = { level, parts: [], inRegion: region.length > 0 };
      }
      if (name === "img" && furniture.length === 0) {
        const src = attribs["src"];
        const resolved = src
          ? normalizeUrl(src, pageUrl, { keepTrackingParams: true })
          : null;
        if (resolved && images.length < MAX_IMAGES) {
          images.push({
            src: resolved,
            alt: "alt" in attribs ? collapse(attribs["alt"]) : null,
            inRegion: region.length > 0,
          });
        }
      }
      if (name === "a") {
        closeAnchor();
        const href = attribs["href"];
        if (href) {
          openAnchor = {
            href,
            nofollow: (attribs["rel"] ?? "")
              .toLowerCase()
              .split(/\s+/)
              .includes("nofollow"),
            parts: [],
            inRegion: region.length > 0,
            outsideFurniture: furniture.length === 0,
          };
        }
      }
    },
    ontext(text) {
      if (jsonLdParts) {
        if (jsonLdChars < MAX_JSON_LD_CHARS) {
          jsonLdParts.push(text);
          jsonLdChars += text.length;
        }
        return;
      }
      if (skipDepth > 0) return;
      openAnchor?.parts.push(text);
      if (furniture.length > 0) return;
      openHeading?.parts.push(text);
      addText(text);
    },
    onclosetag(name) {
      if (SKIPPED_TAGS.has(name)) {
        if (skipDepth > 0) skipDepth -= 1;
        if (name === "script" && jsonLdParts) {
          jsonLdDocs.push(jsonLdParts.join(""));
          jsonLdParts = null;
        }
        return;
      }
      if (skipDepth > 0) return;
      if (name === "a") closeAnchor();
      if (HEADING_LEVELS[name] !== undefined && openHeading) {
        const text = collapse(openHeading.parts.join("")).slice(
          0,
          MAX_HEADING_CHARS,
        );
        if (text && headings.length < MAX_HEADINGS) {
          headings.push({
            level: openHeading.level,
            text,
            inRegion: openHeading.inRegion,
          });
        }
        openHeading = null;
      }
      if (BLOCK_TAGS.has(name)) addText("\n");
      leave(furniture, name);
      leave(region, name);
    },
  });
  parser.write(html);
  parser.end();

  const found: { author?: string; published?: string; modified?: string } = {};
  for (const doc of jsonLdDocs) {
    try {
      readJsonLd(JSON.parse(doc) as unknown, found);
    } catch {
      // Malformed JSON-LD is common; the meta tags are the fallback.
    }
  }

  const regionText = regionParts.join("");
  const useRegion = collapse(regionText).length >= MIN_REGION_CHARS;
  const rawText = useRegion ? regionText : bodyParts.join("");
  const text = rawText
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();

  return {
    headings: headings
      .filter((heading) => !useRegion || heading.inRegion)
      .map(({ level, text: headingText }) => ({ level, text: headingText })),
    text,
    truncated: useRegion ? regionTruncated : bodyTruncated,
    author: found.author ?? author,
    publishedAt: found.published ?? publishedAt,
    modifiedAt: found.modified ?? modifiedAt,
    images: images
      .filter((image) => !useRegion || image.inRegion)
      .map(({ src, alt }) => ({ src, alt })),
    links: Array.from(links, ([targetUrl, entry]) => {
      const inContent = useRegion ? entry.inRegion : entry.outsideFurniture;
      return {
        targetUrl,
        anchor: inContent
          ? (entry.anchorInRegion ?? entry.anchorAny)
          : entry.anchorAny,
        isNofollow: entry.isNofollow,
        inContent,
      };
    }),
  };
}
