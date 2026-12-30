import { beforeEach, describe, expect, it, vi } from "vitest";

const { membership, loadDirectoryViewer, resolvePermissionScope, directoryScopeFilter } =
  vi.hoisted(() => ({
    membership: { findMany: vi.fn() },
    loadDirectoryViewer: vi.fn(),
    resolvePermissionScope: vi.fn(),
    directoryScopeFilter: vi.fn(),
  }));

vi.mock("../../lib/prisma.js", () => ({ prisma: { membership } }));
vi.mock("../../lib/employee-access.js", () => ({ loadDirectoryViewer }));
vi.mock("../../lib/people-directory-scope.js", () => ({
  resolvePermissionScope,
  directoryScopeFilter,
}));

import { membershipCanApproveLeaveRequest, membershipIdsForLeaveReadScope } from "./leave-scope.js";

const req = (permissions: string[]) =>
  ({ organizationId: "org-1", membershipId: "manager", permissions }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  loadDirectoryViewer.mockResolvedValue({ membershipId: "manager", departmentId: "dept" });
  resolvePermissionScope.mockImplementation(
    async (_org: string, _viewer: unknown, permission: string) => permission,
  );
  directoryScopeFilter.mockImplementation(async (_org: string, permission: string) => ({
    id: { in: [permission] },
  }));
  membership.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.map((id) => ({ id })),
  );
});

describe("membershipIdsForLeaveReadScope", () => {
  it("unions granted permission memberships and deduplicates overlaps", async () => {
    directoryScopeFilter.mockImplementation(async (_org: string, permission: string) => ({
      id: { in: permission === "leave.view" ? ["self", "shared"] : ["team", "shared"] },
    }));
    const result = await membershipIdsForLeaveReadScope(req(["leave.view", "leave.approve"]));
    expect(result.membershipIds).toEqual(["self", "shared", "team"]);
    expect(resolvePermissionScope.mock.calls.map((call) => call[2])).toEqual([
      "leave.view",
      "leave.approve",
    ]);
  });

  it("keeps empty scope empty and does not resolve ungranted permissions", async () => {
    directoryScopeFilter.mockImplementation(async (_org: string, permission: string) =>
      permission === "leave.view" ? { id: { in: [] } } : { id: { in: ["team"] } },
    );
    const result = await membershipIdsForLeaveReadScope(req(["leave.view", "leave.edit"]));
    expect(result.membershipIds).toEqual(["team"]);
    expect(resolvePermissionScope.mock.calls.map((call) => call[2])).toEqual([
      "leave.view",
      "leave.edit",
    ]);
  });

  it("preserves a legitimately unrestricted granted scope", async () => {
    directoryScopeFilter.mockImplementation(async (_org: string, permission: string) =>
      permission === "leave.approve" ? null : { id: { in: ["self"] } },
    );
    expect(await membershipIdsForLeaveReadScope(req(["leave.view", "leave.approve"]))).toEqual({
      membershipIds: null,
    });
  });

  it("returns an empty set when no applicable Leave permission is granted", async () => {
    expect(await membershipIdsForLeaveReadScope(req(["attendance.view"]))).toEqual({
      membershipIds: [],
    });
    expect(resolvePermissionScope).not.toHaveBeenCalled();
  });
});

describe("membershipCanApproveLeaveRequest", () => {
  it("requires the approval permission, pending status, and the approval-specific scope", () => {
    const base = {
      granted: true,
      status: "pending",
      membershipId: "team-member",
      actorMembershipId: "manager",
      canSelfDecideOwnRequest: false,
      approvalMembershipIds: ["team-member"],
    };
    expect(membershipCanApproveLeaveRequest(base)).toBe(true);
    expect(
      membershipCanApproveLeaveRequest({ ...base, approvalMembershipIds: ["self-member"] }),
    ).toBe(false);
    expect(membershipCanApproveLeaveRequest({ ...base, granted: false })).toBe(false);
    expect(membershipCanApproveLeaveRequest({ ...base, status: "approved" })).toBe(false);
    expect(
      membershipCanApproveLeaveRequest({
        ...base,
        actorMembershipId: "team-member",
        canSelfDecideOwnRequest: false,
      }),
    ).toBe(false);
    expect(
      membershipCanApproveLeaveRequest({
        ...base,
        actorMembershipId: "team-member",
        canSelfDecideOwnRequest: true,
      }),
    ).toBe(true);
    expect(membershipCanApproveLeaveRequest({ ...base, approvalMembershipIds: null })).toBe(true);
    expect(membershipCanApproveLeaveRequest({ ...base, approvalMembershipIds: [] })).toBe(false);
  });
});
