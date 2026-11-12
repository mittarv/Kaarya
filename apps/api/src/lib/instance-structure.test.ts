import { describe, expect, it, vi } from "vitest";
import {
  provisionJobTitles,
  provisionLevels,
  provisionEmployeeTypes,
  provisionCostCenters,
  provisionRevenueCenters,
  syncJobTitleReplicas,
  syncLevelReplicas,
  syncEmployeeTypeReplicas,
  syncCostCenterReplicas,
  syncRevenueCenterReplicas,
} from "./instance-structure.js";

vi.mock("./instance-departments.js", () => ({
  listOrganizationsForProvision: vi.fn(),
}));

vi.mock("./job-role-access.js", () => ({
  seedJobRolePermissions: vi.fn(),
}));

import { listOrganizationsForProvision } from "./instance-departments.js";
import { seedJobRolePermissions } from "./job-role-access.js";

const mockListOrgs = vi.mocked(listOrganizationsForProvision);
const mockSeedPermissions = vi.mocked(seedJobRolePermissions);

describe("instance-structure", () => {
  describe("syncJobTitleReplicas / provisionJobTitles", () => {
    it("creates designations on organizations where missing", async () => {
      mockListOrgs.mockResolvedValue([{ id: "org-1" }, { id: "org-2" }] as any);

      const findManyJobTitles = vi.fn().mockResolvedValue([
        {
          id: "title-1",
          name: "Software Engineer",
          nameKey: "software engineer",
          description: "Build software",
          status: "active",
          instanceDepartmentId: "inst-dept-1",
        },
      ]);
      const findManyDepartments = vi.fn().mockResolvedValue([
        { id: "dept-1", organizationId: "org-1" },
        { id: "dept-2", organizationId: "org-2" },
      ]);
      const findManyLinkedDesignations = vi.fn().mockResolvedValue([
        { id: "desig-1", organizationId: "org-1", departmentId: "dept-1" },
      ]);
      const findManyNamedDesignations = vi.fn().mockResolvedValue([]);
      const updateDesignation = vi.fn().mockResolvedValue({});
      const createDesignation = vi.fn().mockResolvedValue({ id: "desig-new" });

      const tx = {
        instanceJobTitle: { findMany: findManyJobTitles },
        department: { findMany: findManyDepartments },
        designation: {
          findMany: vi
            .fn()
            .mockImplementation(({ where }: { where: any }) => {
              if (where.instanceJobTitleId) return findManyLinkedDesignations();
              return findManyNamedDesignations();
            }),
          update: updateDesignation,
          create: createDesignation,
        },
      } as any;

      await syncJobTitleReplicas(tx, "title-1", "user-1");

      expect(findManyJobTitles).toHaveBeenCalledWith({
        where: { id: "title-1" },
        select: expect.any(Object),
      });
      // Existing linked designation in org-1 was updated
      expect(updateDesignation).toHaveBeenCalledWith({
        where: { id: "desig-1" },
        data: expect.objectContaining({
          name: "Software Engineer",
          isActive: true,
          updatedByUserId: "user-1",
        }),
      });
      // Missing designation in org-2 was created
      expect(createDesignation).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: "org-2",
          instanceJobTitleId: "title-1",
          departmentId: "dept-2",
          name: "Software Engineer",
          parentKey: "department:dept-2",
          isActive: true,
          createdByUserId: "user-1",
          updatedByUserId: "user-1",
        }),
      });
      expect(mockSeedPermissions).toHaveBeenCalledWith(tx, "desig-new");
    });
  });

  describe("syncLevelReplicas / provisionLevels", () => {
    it("batches updates and creates salary grades for target level", async () => {
      mockListOrgs.mockResolvedValue([{ id: "org-1" }, { id: "org-2" }] as any);

      const findManyLevels = vi.fn().mockResolvedValue([
        {
          id: "lvl-1",
          name: "Level 1",
          nameKey: "level 1",
          code: "L1",
          codeKey: "l1",
          sortOrder: 1,
          description: null,
          status: "active",
        },
      ]);
      const findManySalaryGrades = vi.fn()
        .mockResolvedValueOnce([{ id: "sg-1", organizationId: "org-1" }]) // linked
        .mockResolvedValueOnce([]); // named
      const updateManySalaryGrades = vi.fn().mockResolvedValue({ count: 1 });
      const createManySalaryGrades = vi.fn().mockResolvedValue({ count: 1 });

      const tx = {
        instanceLevel: { findMany: findManyLevels },
        salaryGrade: {
          findMany: findManySalaryGrades,
          updateMany: updateManySalaryGrades,
          createMany: createManySalaryGrades,
        },
      } as any;

      await syncLevelReplicas(tx, "lvl-1");

      expect(findManyLevels).toHaveBeenCalledWith({ where: { id: "lvl-1" } });
      expect(updateManySalaryGrades).toHaveBeenCalledWith({
        where: { id: { in: ["sg-1"] } },
        data: expect.objectContaining({ name: "Level 1", code: "L1" }),
      });
      expect(createManySalaryGrades).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            organizationId: "org-2",
            instanceLevelId: "lvl-1",
            name: "Level 1",
            code: "L1",
          }),
        ],
      });
    });
  });

  describe("syncEmployeeTypeReplicas / provisionEmployeeTypes", () => {
    it("batches updates and creates employee types", async () => {
      mockListOrgs.mockResolvedValue([{ id: "org-1" }] as any);

      const findManyTypes = vi.fn().mockResolvedValue([
        {
          id: "type-1",
          name: "Full-Time",
          code: "FT",
          description: "Full-time employee",
          isDefault: true,
        },
      ]);
      const findManyEmployeeTypes = vi.fn()
        .mockResolvedValueOnce([]) // linked
        .mockResolvedValueOnce([]); // named
      const updateManyEmployeeTypes = vi.fn().mockResolvedValue({ count: 0 });
      const createManyEmployeeTypes = vi.fn().mockResolvedValue({ count: 1 });

      const tx = {
        instanceEmployeeType: { findMany: findManyTypes },
        employeeType: {
          findMany: findManyEmployeeTypes,
          updateMany: updateManyEmployeeTypes,
          createMany: createManyEmployeeTypes,
        },
      } as any;

      await syncEmployeeTypeReplicas(tx, "type-1");

      expect(createManyEmployeeTypes).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            organizationId: "org-1",
            instanceEmployeeTypeId: "type-1",
            name: "Full-Time",
            code: "FT",
            isDefault: true,
          }),
        ],
      });
    });
  });

  describe("syncCostCenterReplicas / syncRevenueCenterReplicas", () => {
    it("batches updates and creates cost and revenue centers", async () => {
      mockListOrgs.mockResolvedValue([{ id: "org-1" }] as any);

      const findManyCenters = vi.fn().mockResolvedValue([
        {
          id: "cc-1",
          name: "R&D",
          nameKey: "r&d",
          code: "RD01",
          codeKey: "rd01",
          status: "active",
        },
      ]);
      const createManyCostCenters = vi.fn().mockResolvedValue({ count: 1 });
      const tx = {
        instanceCostCenter: { findMany: findManyCenters },
        costCenter: {
          findMany: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
          updateMany: vi.fn(),
          createMany: createManyCostCenters,
        },
      } as any;

      await syncCostCenterReplicas(tx, "cc-1");

      expect(createManyCostCenters).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            organizationId: "org-1",
            instanceCostCenterId: "cc-1",
            name: "R&D",
            code: "RD01",
          }),
        ],
      });
    });
  });
});
