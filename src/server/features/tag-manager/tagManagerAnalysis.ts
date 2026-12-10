/**
 * Turns a published Tag Manager container into plain findings (specs/0021).
 * Pure functions: no network, no database.
 *
 * Tag types are recognised from the tag's own settings (a G- measurement ID,
 * an AW- ID, Meta's fbq code) first, and from a short list of well-known
 * type codes second. A custom template can therefore show as "other".
 */
import type {
  TagManagerCondition,
  TagManagerLiveVersion,
  TagManagerTag,
  TagManagerTrigger,
} from "@/server/features/tag-manager/tagManagerClient";

type TagKind = "ga4" | "google-ads" | "meta" | "linkedin" | "other";

const GA4_ID = /^G-[A-Z0-9]{8,12}$/;
const GOOGLE_ADS_ID = /^AW-\d{8,11}/;
const GA4_TYPES = new Set(["gaawc", "gaawe"]);
const GOOGLE_ADS_CONVERSION_TYPES = new Set(["awct", "flc", "fls"]);
const GOOGLE_ADS_TYPES = new Set([...GOOGLE_ADS_CONVERSION_TYPES, "sp"]);
const FORM_OR_THANKS = /thank|success|confirm|submitted|enquiry-sent/i;

const OPERATORS: Record<string, string> = {
  equals: "equals",
  contains: "contains",
  startsWith: "starts with",
  endsWith: "ends with",
  matchRegex: "matches the pattern",
  cssSelector: "matches the selector",
  greater: "is greater than",
  greaterOrEquals: "is at least",
  less: "is less than",
  lessOrEquals: "is at most",
};

function values(tag: TagManagerTag): string[] {
  return tag.parameter.flatMap((p) => (p.value ? [p.value] : []));
}

function tagKind(tag: TagManagerTag): TagKind {
  const all = values(tag);
  if (GA4_TYPES.has(tag.type) || all.some((v) => GA4_ID.test(v))) return "ga4";
  if (GOOGLE_ADS_TYPES.has(tag.type) || all.some((v) => GOOGLE_ADS_ID.test(v)))
    return "google-ads";
  const text = `${tag.name} ${all.join(" ")}`;
  if (/fbq\(|facebook\.com\/tr|facebook pixel|meta pixel/i.test(text))
    return "meta";
  if (tag.type === "bzi" || /linkedin/i.test(tag.name)) return "linkedin";
  return "other";
}

/** A tag that records an enquiry or sale, not just a page view. */
function isConversionTag(tag: TagManagerTag, kind: TagKind): boolean {
  if (kind === "meta" || kind === "linkedin") return true;
  if (kind === "google-ads") {
    return (
      GOOGLE_ADS_CONVERSION_TYPES.has(tag.type) || /conversion/i.test(tag.name)
    );
  }
  return false;
}

function describeCondition(condition: TagManagerCondition): string {
  const arg = (key: string) =>
    condition.parameter.find((p) => p.key === key)?.value ?? "";
  const negated = arg("negate") === "true";
  const operator = OPERATORS[condition.type] ?? condition.type;
  return `${arg("arg0")} ${negated ? "does not " : ""}${operator} ${arg("arg1")}`
    .replace(/\s+/g, " ")
    .trim();
}

function triggerConditions(trigger: TagManagerTrigger): string[] {
  return [
    ...trigger.filter,
    ...trigger.customEventFilter,
    ...trigger.autoEventFilter,
  ].map(describeCondition);
}

interface TagSummary {
  name: string;
  type: string;
  kind: TagKind;
  status: "active" | "paused";
  firingTriggers: string[];
  measurementIds: string[];
}

interface TriggerSummary {
  name: string;
  type: string;
  conditions: string[];
  isFormOrThankYou: boolean;
}

interface TagManagerSetup {
  published: boolean;
  tags: TagSummary[];
  triggers: TriggerSummary[];
  checks: {
    ga4Tag: {
      present: boolean;
      measurementIds: string[];
      /** True when a tag's ID is a web stream of the project's GA4 property; null when unknown. */
      matchesProperty: boolean | null;
      mismatchedIds: string[];
    };
    conversionTags: Array<{ name: string; kind: TagKind; status: string }>;
    pausedTags: string[];
    tagsWithoutTrigger: string[];
    formOrThankYouTriggers: string[];
    unpublishedChanges: boolean;
  };
  /** Plain-English findings, most important first. */
  findings: string[];
}

export function analyzeTagManagerSetup(input: {
  version: TagManagerLiveVersion | null;
  workspaceChangeCount: number;
  /** Web stream measurement IDs of the project's GA4 property; null if unreadable. */
  propertyMeasurementIds: string[] | null;
}): TagManagerSetup {
  const triggerNames = new Map(
    (input.version?.trigger ?? []).map((t) => [t.triggerId ?? "", t.name]),
  );
  const tags: TagSummary[] = (input.version?.tag ?? []).map((tag) => ({
    name: tag.name,
    type: tag.type,
    kind: tagKind(tag),
    status: tag.paused ? "paused" : "active",
    firingTriggers: tag.firingTriggerId.map(
      (id) => triggerNames.get(id) ?? `built-in trigger ${id}`,
    ),
    measurementIds: values(tag).filter((v) => GA4_ID.test(v)),
  }));
  const triggers: TriggerSummary[] = (input.version?.trigger ?? []).map(
    (trigger) => {
      const conditions = triggerConditions(trigger);
      return {
        name: trigger.name,
        type: trigger.type,
        conditions,
        isFormOrThankYou:
          trigger.type === "formSubmission" ||
          conditions.some((c) => FORM_OR_THANKS.test(c)) ||
          FORM_OR_THANKS.test(trigger.name),
      };
    },
  );

  const ga4Ids = [...new Set(tags.flatMap((tag) => tag.measurementIds))];
  const ga4Present = tags.some((tag) => tag.kind === "ga4");
  const propertyIds = input.propertyMeasurementIds;
  const mismatchedIds =
    propertyIds === null
      ? []
      : ga4Ids.filter((id) => !propertyIds.includes(id));
  // Event tags often point at a configuration tag or a variable, so the ID
  // can be unreadable even when a GA4 tag exists.
  const matchesProperty =
    propertyIds === null || ga4Ids.length === 0
      ? null
      : ga4Ids.some((id) => propertyIds.includes(id));

  const conversionTags = (input.version?.tag ?? []).flatMap((tag, index) => {
    const summary = tags[index];
    return summary && isConversionTag(tag, summary.kind)
      ? [{ name: tag.name, kind: summary.kind, status: summary.status }]
      : [];
  });
  const pausedTags = tags
    .filter((t) => t.status === "paused")
    .map((t) => t.name);
  const tagsWithoutTrigger = tags
    .filter((t) => t.firingTriggers.length === 0)
    .map((t) => t.name);
  const formOrThankYouTriggers = triggers
    .filter((t) => t.isFormOrThankYou)
    .map((t) => t.name);
  const unpublishedChanges = input.workspaceChangeCount > 0;

  const findings: string[] = [];
  if (!input.version) {
    findings.push(
      "This container has no published version, so none of its tags are live.",
    );
  }
  if (input.version && !ga4Present) {
    findings.push("No Google Analytics 4 tag is published in this container.");
  }
  if (matchesProperty === false) {
    findings.push(
      `The GA4 tag sends to ${mismatchedIds.join(", ")}, which is not a web stream of the GA4 property this project reads (${(propertyIds ?? []).join(", ") || "none"}). Reports here will not see that data.`,
    );
  }
  if (input.version && conversionTags.length === 0) {
    findings.push(
      "No conversion tags (Google Ads conversion, Meta pixel, LinkedIn) are published.",
    );
  }
  for (const name of pausedTags) findings.push(`Tag "${name}" is paused.`);
  for (const name of tagsWithoutTrigger) {
    findings.push(`Tag "${name}" has no trigger, so it never fires.`);
  }
  if (input.version && formOrThankYouTriggers.length === 0) {
    findings.push(
      "No form-submission or thank-you-page trigger exists, so enquiries may not be recorded.",
    );
  }
  if (unpublishedChanges) {
    findings.push(
      `The workspace has ${input.workspaceChangeCount} change(s) that are not published yet, so the live container differs from what you see in Tag Manager.`,
    );
  }

  return {
    published: input.version !== null,
    tags,
    triggers,
    checks: {
      ga4Tag: {
        present: ga4Present,
        measurementIds: ga4Ids,
        matchesProperty,
        mismatchedIds,
      },
      conversionTags,
      pausedTags,
      tagsWithoutTrigger,
      formOrThankYouTriggers,
      unpublishedChanges,
    },
    findings,
  };
}
