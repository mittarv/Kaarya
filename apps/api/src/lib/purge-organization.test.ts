import { describe, expect, it, vi } from "vitest";
import { purgeOrganization } from "./purge-organization.js";

const orgId = "org-1";

describe("purgeOrganization", () => {
  it("clears Restrict FK blockers before deleting structure and the organization", async () => {
    const callOrder: string[] = [];
    const track =
      (name: string, result: unknown = { count: 1 }) =>
      async (..._args: unknown[]) => {
        callOrder.push(name);
        return result;
      };

    const tx = {
      membership: {
        updateMany: vi.fn(track("membership.updateMany")),
      },
      department: {
        updateMany: vi.fn(track("department.updateMany")),
      },
      exitCase: {
        deleteMany: vi.fn(track("exitCase.deleteMany")),
      },
      leaveRequest: {
        deleteMany: vi.fn(track("leaveRequest.deleteMany")),
      },
      leaveBalanceLedger: {
        deleteMany: vi.fn(track("leaveBalanceLedger.deleteMany")),
      },
      compOffRequest: {
        deleteMany: vi.fn(track("compOffRequest.deleteMany")),
      },
      compOffCredit: {
        deleteMany: vi.fn(track("compOffCredit.deleteMany")),
      },
      designation: {
        findMany: vi.fn(async () => {
          callOrder.push("designation.findMany");
          return [{ id: "des-1" }, { id: "des-2" }];
        }),
        deleteMany: vi.fn(track("designation.deleteMany")),
      },
      designationPermission: {
        deleteMany: vi.fn(track("designationPermission.deleteMany")),
      },
      organization: {
        delete: vi.fn(track("organization.delete", { id: orgId })),
      },
    };

    await purgeOrganization(tx as never, orgId);

    expect(tx.membership.updateMany).toHaveBeenCalledWith({
      where: { organizationId: orgId },
      data: {
        designationId: null,
        departmentId: null,
        reportsToMembershipId: null,
        salaryGradeId: null,
      },
    });
    expect(tx.department.updateMany).toHaveBeenCalledWith({
      where: { organizationId: orgId },
      data: { headMembershipId: null },
    });
    expect(tx.exitCase.deleteMany).toHaveBeenCalledWith({ where: { organizationId: orgId } });
    expect(tx.leaveRequest.deleteMany).toHaveBeenCalledWith({ where: { organizationId: orgId } });
    expect(tx.designationPermission.deleteMany).toHaveBeenCalledWith({
      where: { designationId: { in: ["des-1", "des-2"] } },
    });
    expect(tx.designation.deleteMany).toHaveBeenCalledWith({ where: { organizationId: orgId } });
    expect(tx.organization.delete).toHaveBeenCalledWith({ where: { id: orgId } });

    const membershipClearAt = callOrder.indexOf("membership.updateMany");
    const departmentClearAt = callOrder.indexOf("department.updateMany");
    const leaveAt = callOrder.indexOf("leaveRequest.deleteMany");
    const exitAt = callOrder.indexOf("exitCase.deleteMany");
    const designationAt = callOrder.indexOf("designation.deleteMany");
    const orgDeleteAt = callOrder.indexOf("organization.delete");

    expect(membershipClearAt).toBeGreaterThanOrEqual(0);
    expect(departmentClearAt).toBeGreaterThanOrEqual(0);
    expect(leaveAt).toBeGreaterThan(membershipClearAt);
    expect(exitAt).toBeGreaterThan(membershipClearAt);
    expect(designationAt).toBeGreaterThan(leaveAt);
    expect(orgDeleteAt).toBeGreaterThan(designationAt);
    // Comp-off requests restrict their leave type, so they must go before the org cascade.
    expect(callOrder.indexOf("compOffRequest.deleteMany")).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf("compOffRequest.deleteMany")).toBeLessThan(orgDeleteAt);
  });

  it("still deletes the organization when there are no job titles", async () => {
    const tx = {
      membership: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      department: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      exitCase: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      leaveRequest: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      leaveBalanceLedger: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      compOffRequest: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      compOffCredit: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      designation: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      designationPermission: { deleteMany: vi.fn() },
      organization: { delete: vi.fn().mockResolvedValue({ id: orgId }) },
    };

    await purgeOrganization(tx as never, orgId);

    expect(tx.designationPermission.deleteMany).not.toHaveBeenCalled();
    expect(tx.organization.delete).toHaveBeenCalledWith({ where: { id: orgId } });
  });
});
