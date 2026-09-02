import { describe, expect, it } from "vitest";
import {
  buildOrgSetupProgress,
  evaluateEntitySetup,
  setupPriorInviteStepsComplete,
} from "./org-setup-progress.js";

describe("evaluateEntitySetup", () => {
  it("requires company name, logo, and registered office fields", () => {
    const result = evaluateEntitySetup({
      companyName: "Acme",
      logoUrl: "https://example.com/logo.png",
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
    expect(result.missingFields).toContain("Company logo");
    expect(result.missingFields).toContain("Registered office state");
  });
});

describe("buildOrgSetupProgress", () => {
  it("returns empty steps before onboarding completes", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: false,
      entityComplete: false,
      entityMissingFields: [],
      departmentCount: 0,
      jobPositionCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.steps).toEqual([]);
    expect(progress.complete).toBe(false);
  });

  it("orders steps and finds the next incomplete item", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 0,
      jobPositionCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.completedCount).toBe(1);
    expect(progress.nextStep?.id).toBe("departments");
    expect(progress.steps.map((step) => step.id)).toEqual([
      "entity_registered_office",
      "departments",
      "access_reviewed",
      "non_admin_member",
    ]);
  });

  it("marks steps after the next one as locked", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 0,
      jobPositionCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.nextStep?.id).toBe("departments");
    expect(progress.steps.find((step) => step.id === "departments")?.locked).toBe(false);
    expect(progress.steps.find((step) => step.id === "access_reviewed")?.locked).toBe(true);
    expect(progress.steps.find((step) => step.id === "non_admin_member")?.locked).toBe(true);
  });

  it("changes the departments step title as structure is filled in", () => {
    const afterDepartments = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 1,
      jobPositionCount: 0,
      jobRoleCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(afterDepartments.nextStep?.id).toBe("departments");
    expect(afterDepartments.nextStep?.title).toBe("Add job positions");
  });

  it("marks complete when all signals are satisfied", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      entityMissingFields: [],
      departmentCount: 2,
      jobPositionCount: 1,
      jobRoleCount: 1,
      accessReviewed: true,
      nonAdminOnboarded: true,
    });
    expect(progress.complete).toBe(true);
    expect(progress.nextStep).toBeNull();
  });

  it("requires entity, departments, job positions, job roles, and access review before invites", () => {
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 1,
        jobPositionCount: 1,
        jobRoleCount: 1,
        accessReviewed: true,
      }),
    ).toBe(true);
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 0,
        jobPositionCount: 1,
        jobRoleCount: 1,
        accessReviewed: true,
      }),
    ).toBe(false);
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 1,
        jobPositionCount: 0,
        jobRoleCount: 1,
        accessReviewed: true,
      }),
    ).toBe(false);
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 1,
        jobPositionCount: 1,
        jobRoleCount: 0,
        accessReviewed: true,
      }),
    ).toBe(false);
  });

  it("counts only consecutive completed steps from the start", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: false,
      entityMissingFields: ["Company logo"],
      departmentCount: 2,
      jobPositionCount: 1,
      jobRoleCount: 1,
      accessReviewed: true,
      nonAdminOnboarded: true,
    });
    expect(progress.completedCount).toBe(0);
    expect(progress.nextStep?.id).toBe("entity_registered_office");
    expect(progress.steps[0].missingFields).toEqual(["Company logo"]);
    expect(progress.complete).toBe(false);
  });
});
