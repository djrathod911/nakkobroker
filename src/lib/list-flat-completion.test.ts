import { describe, expect, it } from "vitest";
import { emptyDraft, sectionStatuses, restoreFlatDraft, stepSchemas } from "./list-flat";

describe("availability does not block the property step", () => {
  // Regression: a new vacant listing shows today in the date box while the
  // draft stores "" — Continue must not fail with "Pick the move-in date".
  it("accepts the default vacant draft with no saved date", () => {
    const result = stepSchemas[1]?.safeParse(emptyDraft);
    const availabilityIssues = result?.success === false
      ? result.error.issues.filter((issue) => String(issue.path[0]) === "available_from_date")
      : [];
    expect(availabilityIssues).toHaveLength(0);
  });

  it("accepts a restored legacy Immediate draft with no saved date", () => {
    const restored = restoreFlatDraft(
      { availability_status: "available", available_from: "Immediate" } as never,
      1,
    );
    expect(restored.available_from_date).toBe("");
    expect(restored.occupancy_status).toBe("vacant");
    const result = stepSchemas[1]?.safeParse(restored);
    const availabilityIssues = result?.success === false
      ? result.error.issues.filter((issue) => String(issue.path[0]) === "available_from_date")
      : [];
    expect(availabilityIssues).toHaveLength(0);
  });
});

describe("listing section completion", () => {
  it("does not complete pricing from preset values", () => {
    expect(sectionStatuses(emptyDraft, 0)[2]?.complete).toBe(false);
  });
  it("does not complete pricing from only one entered amount", () => {
    expect(sectionStatuses({ ...emptyDraft, rent: 50000, enteredFields: ["rent"] }, 0)[2]?.complete).toBe(false);
  });
  it("completes pricing when all amounts are entered, including zero expenses", () => {
    expect(sectionStatuses({ ...emptyDraft, deposit: 0, maintenance: 0, enteredFields: ["rent", "deposit", "maintenance"] }, 0)[2]?.complete).toBe(true);
  });
  it("completes valid pricing when explicitly confirmed", () => {
    expect(sectionStatuses({ ...emptyDraft, confirmedSections: [2] }, 0)[2]?.complete).toBe(true);
  });
  it("removes completion after a confirmed section becomes invalid", () => {
    expect(sectionStatuses({ ...emptyDraft, rent: 0, confirmedSections: [2] }, 0)[2]?.complete).toBe(false);
  });
  it("keeps untouched future pricing incomplete in a legacy property-step draft", () => {
    const statuses = sectionStatuses(restoreFlatDraft(emptyDraft, 1), 0);
    expect(statuses[0]?.complete).toBe(true);
    expect(statuses[2]?.complete).toBe(false);
  });
  it("restores explicitly confirmed sections regardless of current step", () => {
    expect(sectionStatuses(restoreFlatDraft({ ...emptyDraft, confirmedSections: [2] }, 0), 0)[2]?.complete).toBe(true);
  });
  it("requires actual photos rather than visiting or skipping the photo step", () => {
    expect(sectionStatuses({ ...emptyDraft, confirmedSections: [3] }, 0)[3]?.complete).toBe(false);
    expect(sectionStatuses(emptyDraft, 1)[3]?.complete).toBe(true);
  });
  it("does not let completing pricing complete property or review", () => {
    const statuses = sectionStatuses({ ...emptyDraft, confirmedSections: [2] }, 0);
    expect(statuses[1]?.complete).toBe(false);
    expect(statuses[4]?.complete).toBe(false);
  });
});