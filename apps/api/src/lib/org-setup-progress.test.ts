import { describe, expect, it } from "vitest";
import {
  buildOrgSetupProgress,
  evaluateEntitySetup,
  setupPriorInviteStepsComplete,
} from "./org-setup-progress.js";

describe("evaluateEntitySetup", () => {
  it("requires entity name and registered office fields, not a logo", () => {
    const result = evaluateEntitySetup({
      companyName: "Acme",
      logoUrl: null,
      registeredOffice: {
        addressLine: "221B Baker Street",
        country: "IN",
        state: "KA",
        city: "Bengaluru",
      },
      orgAddress: null,
    });
    expect(result.complete).toBe(true);
    expect(result.missingFields).toEqual([]);
  });

  it("lists missing mandatory fields", () => {
    const result = evaluateEntitySetup({
      companyName: "Acme",
      logoUrl: null,
      registeredOffice: {
        addressLine: "",
        country: "IN",
        state: null,
        city: "",
      },
      orgAddress: { country: "IN", addressLine1: "Line 1", city: "City" },
    });
    expect(result.complete).toBe(false);
    expect(result.missingFields).not.toContain("Company logo");
    expect(result.missingFields).toContain("Registered office state");
  });
});

describe("buildOrgSetupProgress", () => {
  it("shows checklist steps even before the old onboard flag is set", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: false,
      entityComplete: false,
      entityMissingFields: ["Registered office country"],
      departmentCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.steps.map((step) => step.id)).toEqual([
      "entity_registered_office",
      "job_titles",
      "access_reviewed",
      "non_admin_member",
    ]);
    expect(progress.nextStep?.id).toBe("entity_registered_office");
    expect(progress.complete).toBe(false);
  });

  it("orders independent reminders and finds the next incomplete item", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.completedCount).toBe(1);
    expect(progress.nextStep?.id).toBe("job_titles");
    expect(progress.steps.map((step) => step.id)).toEqual([
      "entity_registered_office",
      "job_titles",
      "access_reviewed",
      "non_admin_member",
    ]);
  });

  it("keeps every incomplete step unlocked so they can be done independently", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 1,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.nextStep?.id).toBe("job_titles");
    expect(progress.nextStep?.title).toBe("Organization structure");
    expect(progress.nextStep?.href).toBe("/app/overview");
    expect(progress.steps.every((step) => step.locked === false)).toBe(true);
  });

  it("marks complete when all signals are satisfied", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 2,
      jobRoleCount: 1,
      accessReviewed: true,
      nonAdminOnboarded: true,
    });
    expect(progress.complete).toBe(true);
    expect(progress.nextStep).toBeNull();
  });

  it("does not gate invites on the legacy onboard flag", () => {
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: false,
        departmentCount: 0,
        jobRoleCount: 0,
        accessReviewed: false,
      }),
    ).toBe(true);
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: false,
        entityComplete: true,
        departmentCount: 1,
        jobRoleCount: 1,
        accessReviewed: true,
      }),
    ).toBe(true);
  });

  it("counts every completed step in the progress total", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: false,
      entityMissingFields: ["Registered office city"],
      departmentCount: 2,
      jobRoleCount: 1,
      accessReviewed: true,
      nonAdminOnboarded: true,
    });
    expect(progress.completedCount).toBe(3);
    expect(progress.nextStep?.id).toBe("entity_registered_office");
    expect(progress.steps[0].missingFields).toEqual(["Registered office city"]);
    expect(progress.complete).toBe(false);
  });
});
