import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => {
  const mockPrisma = {
    membership: { findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    department: { findMany: vi.fn() },
  };
  return { mockPrisma };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: mockPrisma }));

import orgChartRouter from "./org-chart.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: string, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method.toLowerCase()],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

describe("org-chart.routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns hierarchy nodes, departments, and organization info", async () => {
    mockPrisma.membership.findMany.mockResolvedValueOnce([
      {
        id: "mem-ceo",
        employeeNumber: "EMP001",
        reportsToMembershipId: null,
        departmentId: "dept-1",
        designationId: "des-1",
        employmentType: "Full-time",
        profileComplete: true,
        primaryWorkLocation: "Bangalore HQ",
        workLocation: "Bangalore",
        user: {
          id: "u-1",
          firstName: "Alice",
          lastName: "CEO",
          email: "alice@example.com",
          avatarUrl: "https://example.com/alice.png",
        },
        department: { id: "dept-1", name: "Executive" },
        designation: { id: "des-1", name: "Chief Executive Officer" },
        headedDepartments: [{ id: "dept-1", name: "Executive" }],
      },
      {
        id: "mem-eng",
        employeeNumber: "EMP002",
        reportsToMembershipId: "mem-ceo",
        departmentId: "dept-2",
        designationId: "des-2",
        employmentType: "Full-time",
        profileComplete: false, // new
        primaryWorkLocation: "Hyderabad",
        workLocation: null,
        user: {
          id: "u-2",
          firstName: "Bob",
          lastName: "Engineer",
          email: "bob@example.com",
          avatarUrl: null,
        },
        department: { id: "dept-2", name: "Engineering" },
        designation: { id: "des-2", name: "VP of Engineering" },
        headedDepartments: [],
      },
      {
        id: "mem-orphan",
        employeeNumber: "EMP003",
        reportsToMembershipId: "exited-manager-id",
        departmentId: "dept-2",
        designationId: "des-3",
        employmentType: "Full-time",
        profileComplete: true,
        primaryWorkLocation: "Remote",
        workLocation: null,
        user: {
          id: "u-3",
          firstName: "Charlie",
          lastName: "Dev",
          email: "charlie@example.com",
          avatarUrl: null,
        },
        department: { id: "dept-2", name: "Engineering" },
        designation: { id: "des-3", name: "Software Engineer" },
        headedDepartments: [],
      },
    ]);

    mockPrisma.organization.findUnique.mockResolvedValueOnce({
      id: "org-1",
      name: "Acme Corp",
      legalName: "Acme Corporation Inc.",
      logoUrl: "https://example.com/logo.png",
    });

    mockPrisma.department.findMany.mockResolvedValueOnce([
      {
        id: "dept-1",
        name: "Executive",
        code: "EXEC",
        headMembershipId: "mem-ceo",
        head: {
          id: "mem-ceo",
          user: {
            firstName: "Alice",
            lastName: "CEO",
            email: "alice@example.com",
            avatarUrl: "https://example.com/alice.png",
          },
        },
      },
      {
        id: "dept-2",
        name: "Engineering",
        code: "ENG",
        headMembershipId: null, // no head
        head: null,
      },
    ]);

    const handler = handlerFor(orgChartRouter, "get", "/");
    const res = makeRes();

    await handler(
      {
        organizationId: "org-1",
        membershipId: "mem-eng",
        user: { id: "u-2" },
        permissions: ["people.read", "people.edit"],
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      success: boolean;
      data: {
        nodes: Array<{
          membershipId: string;
          directReportsCount: number;
          managerExited: boolean;
          isNew: boolean;
          isDepartmentHead: boolean;
        }>;
        departments: Array<{ id: string; memberCount: number; headName: string | null }>;
        organization: { name: string; logoUrl: string | null };
        currentUser: { membershipId: string };
        adminSummary: {
          missingManagerCount: number;
          managerExitedCount: number;
          departmentsWithoutHeadCount: number;
        } | null;
      };
    };

    expect(body.success).toBe(true);
    expect(body.data.nodes).toHaveLength(3);

    // CEO node
    const ceo = body.data.nodes.find((n) => n.membershipId === "mem-ceo")!;
    expect(ceo.directReportsCount).toBe(1); // Bob reports to CEO
    expect(ceo.managerExited).toBe(false);
    expect(ceo.isDepartmentHead).toBe(true);

    // Bob node
    const bob = body.data.nodes.find((n) => n.membershipId === "mem-eng")!;
    expect(bob.isNew).toBe(true);
    expect(bob.directReportsCount).toBe(0);

    // Charlie node (manager exited)
    const charlie = body.data.nodes.find((n) => n.membershipId === "mem-orphan")!;
    expect(charlie.managerExited).toBe(true);

    // Departments
    expect(body.data.departments).toHaveLength(2);
    expect(body.data.departments.find((d) => d.id === "dept-1")?.memberCount).toBe(1);
    expect(body.data.departments.find((d) => d.id === "dept-2")?.memberCount).toBe(2);

    // Admin summary (since caller has people.edit)
    expect(body.data.adminSummary).toEqual({
      missingManagerCount: 1, // CEO has reportsToMembershipId == null
      managerExitedCount: 1, // Charlie
      departmentsWithoutHeadCount: 1, // dept-2 has headMembershipId: null
    });

    expect(body.data.organization.name).toBe("Acme Corp");
    expect(body.data.currentUser.membershipId).toBe("mem-eng");
  });

  it("omits adminSummary when caller only has people.read", async () => {
    mockPrisma.membership.findMany.mockResolvedValueOnce([]);
    mockPrisma.organization.findUnique.mockResolvedValueOnce({
      id: "org-1",
      name: "Acme Corp",
      legalName: null,
      logoUrl: null,
    });
    mockPrisma.department.findMany.mockResolvedValueOnce([]);

    const handler = handlerFor(orgChartRouter, "get", "/");
    const res = makeRes();

    await handler(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        user: { id: "u-1" },
        permissions: ["people.read"],
      } as never,
      res as never,
    );

    const body = res.body as { success: boolean; data: { adminSummary: unknown } };
    expect(body.data.adminSummary).toBeNull();
  });
});
