import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));

import {
  canReviewServiceRequest,
  reviewableRequestsWhere,
  reviewPermissionFor,
} from "./request-review-access.js";

describe("request-review-access", () => {
  it("routes request types to the HR or Finance review permission", () => {
    expect(reviewPermissionFor({ category: "hr_admin" })).toBe("requests.hr.review");
    expect(reviewPermissionFor({ category: "other" })).toBe("requests.hr.review");
    expect(reviewPermissionFor({ category: "finance" })).toBe("requests.finance.review");
    expect(reviewPermissionFor({ category: "forms", reviewerPermission: "finance" })).toBe(
      "requests.finance.review",
    );
    expect(reviewPermissionFor({ category: "forms", reviewerPermission: "hr" })).toBe(
      "requests.hr.review",
    );
  });

  it("allows only reviewers holding the routed permission with the employee in scope", () => {
    const hrType = { category: "hr_admin" };
    const financeType = { category: "finance" };

    expect(canReviewServiceRequest({ "requests.hr.review": null }, hrType, "mem-1")).toBe(true);
    expect(canReviewServiceRequest({ "requests.hr.review": null }, financeType, "mem-1")).toBe(
      false,
    );
    expect(canReviewServiceRequest({ "requests.hr.review": ["mem-1"] }, hrType, "mem-1")).toBe(
      true,
    );
    expect(canReviewServiceRequest({ "requests.hr.review": ["mem-2"] }, hrType, "mem-1")).toBe(
      false,
    );
    expect(canReviewServiceRequest({}, hrType, "mem-1")).toBe(false);
  });

  it("builds no query for someone without a review permission", () => {
    expect(reviewableRequestsWhere({})).toBeNull();
  });

  it("combines each held permission with its own scope", () => {
    const where = reviewableRequestsWhere({
      "requests.hr.review": null,
      "requests.finance.review": ["mem-1", "mem-2"],
    });

    expect(where?.OR).toHaveLength(2);
    expect(where?.OR?.[0]).not.toHaveProperty("membershipId");
    expect(where?.OR?.[1]).toMatchObject({ membershipId: { in: ["mem-1", "mem-2"] } });
  });
});
