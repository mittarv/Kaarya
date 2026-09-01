import { describe, expect, it } from "vitest";
import { buildOrgSetupProgress, setupPriorInviteStepsComplete } from "./org-setup-progress.js";

describe("buildOrgSetupProgress", () => {
  it("returns empty steps before onboarding completes", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: false,
      entityComplete: false,
      departmentCount: 0,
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
      departmentCount: 0,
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
      departmentCount: 0,
      accessReviewed: false,
      nonAdminOnboarded: false,
    });
    expect(progress.nextStep?.id).toBe("departments");
    expect(progress.steps.find((step) => step.id === "departments")?.locked).toBe(false);
    expect(progress.steps.find((step) => step.id === "access_reviewed")?.locked).toBe(true);
    expect(progress.steps.find((step) => step.id === "non_admin_member")?.locked).toBe(true);
  });

  it("marks complete when all signals are satisfied", () => {
    const progress = buildOrgSetupProgress({
      onboardingComplete: true,
      entityComplete: true,
      departmentCount: 2,
      accessReviewed: true,
      nonAdminOnboarded: true,
    });
    expect(progress.complete).toBe(true);
    expect(progress.nextStep).toBeNull();
  });

  it("requires entity, departments, and access review before invites", () => {
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 1,
        accessReviewed: true,
      }),
    ).toBe(true);
    expect(
      setupPriorInviteStepsComplete({
        onboardingComplete: true,
        entityComplete: true,
        departmentCount: 0,
        accessReviewed: true,
      }),
    ).toBe(false);
  });
});
