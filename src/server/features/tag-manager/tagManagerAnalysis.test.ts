import { describe, expect, it } from "vitest";
import { analyzeTagManagerSetup } from "@/server/features/tag-manager/tagManagerAnalysis";
import type {
  TagManagerLiveVersion,
  TagManagerTag,
  TagManagerTrigger,
} from "@/server/features/tag-manager/tagManagerClient";

const PROPERTY_IDS = ["G-MAIN123456"];

function tag(overrides: Partial<TagManagerTag> = {}): TagManagerTag {
  return {
    name: "GA4",
    type: "googtag",
    parameter: [{ key: "tagId", value: "G-MAIN123456" }],
    firingTriggerId: ["t1"],
    ...overrides,
  };
}

function trigger(
  overrides: Partial<TagManagerTrigger> = {},
): TagManagerTrigger {
  return {
    triggerId: "t1",
    name: "All pages",
    type: "pageview",
    filter: [],
    customEventFilter: [],
    autoEventFilter: [],
    ...overrides,
  };
}

function analyze(
  version: Partial<TagManagerLiveVersion> | null,
  extra: { changes?: number; ids?: string[] | null } = {},
) {
  return analyzeTagManagerSetup({
    version: version && { tag: [], trigger: [], ...version },
    workspaceChangeCount: extra.changes ?? 0,
    propertyMeasurementIds: extra.ids === undefined ? PROPERTY_IDS : extra.ids,
  });
}

describe("analyzeTagManagerSetup", () => {
  it("accepts a GA4 tag whose measurement ID is a stream of the project's property", () => {
    const setup = analyze({ tag: [tag()], trigger: [trigger()] });

    expect(setup.checks.ga4Tag).toMatchObject({
      present: true,
      matchesProperty: true,
      mismatchedIds: [],
    });
    expect(setup.tags[0]?.firingTriggers).toEqual(["All pages"]);
  });

  it("flags a GA4 tag that sends to a different property", () => {
    const setup = analyze(
      {
        tag: [tag({ parameter: [{ key: "tagId", value: "G-OTHER12345" }] })],
        trigger: [trigger()],
      },
      {},
    );

    expect(setup.checks.ga4Tag.matchesProperty).toBe(false);
    expect(setup.findings.join(" ")).toContain("G-OTHER12345");
  });

  it("flags paused tags, tags with no trigger, and unpublished workspace changes", () => {
    const setup = analyze(
      {
        tag: [
          tag(),
          tag({ name: "Paused pixel", paused: true }),
          tag({ name: "Orphan", firingTriggerId: [] }),
        ],
        trigger: [trigger()],
      },
      { changes: 3 },
    );

    expect(setup.checks).toMatchObject({
      pausedTags: ["Paused pixel"],
      tagsWithoutTrigger: ["Orphan"],
      unpublishedChanges: true,
    });
  });

  it("detects conversion tags and form or thank-you triggers", () => {
    const setup = analyze({
      tag: [
        tag(),
        tag({
          name: "Ads enquiry",
          type: "awct",
          parameter: [{ key: "conversionId", value: "123456789" }],
        }),
        tag({
          name: "Meta",
          type: "html",
          parameter: [
            { key: "html", value: "<script>fbq('init','1')</script>" },
          ],
        }),
      ],
      trigger: [
        trigger(),
        trigger({
          triggerId: "t2",
          name: "Thanks page",
          type: "pageview",
          filter: [
            {
              type: "contains",
              parameter: [
                { key: "arg0", value: "{{Page Path}}" },
                { key: "arg1", value: "/thank-you" },
              ],
            },
          ],
        }),
      ],
    });

    expect(setup.checks.conversionTags.map((t) => t.name)).toEqual([
      "Ads enquiry",
      "Meta",
    ]);
    expect(setup.checks.formOrThankYouTriggers).toEqual(["Thanks page"]);
    expect(setup.triggers[1]?.conditions).toEqual([
      "{{Page Path}} contains /thank-you",
    ]);
  });

  it("says so when the container has never been published", () => {
    const setup = analyze(null);

    expect(setup.published).toBe(false);
    expect(setup.findings[0]).toContain("no published version");
  });
});
