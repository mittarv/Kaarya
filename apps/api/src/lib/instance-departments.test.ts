import { describe, expect, it, vi } from "vitest";
import {
  deleteInstanceDepartmentIfAllowed,
  formatInstanceDepartmentInUseMessage,
  syncReplicasForInstanceDepartment,
} from "./instance-departments.js";

vi.mock("./org-dependencies.js", () => ({
  countDepartmentDependencies: vi.fn(),
}));

import { countDepartmentDependencies } from "./org-dependencies.js";

const countDeps = vi.mocked(countDepartmentDependencies);

describe("syncReplicasForInstanceDepartment", () => {
  it("updates name and nameKey without touching status when status is omitted", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = { department: { updateMany } } as never;

    await syncReplicasForInstanceDepartment(
      tx,
      "dept-1",
      { name: "Sales Ops", nameKey: "sales ops" },
      "actor-1",
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: { instanceDepartmentId: "dept-1" },
      data: {
        name: "Sales Ops",
        nameKey: "sales ops",
        updatedByUserId: "actor-1",
      },
    });
  });

  it("includes status only when the catalog status is provided", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = { department: { updateMany } } as never;

    await syncReplicasForInstanceDepartment(
      tx,
      "dept-1",
      { name: "Sales", nameKey: "sales", status: "inactive" },
      "actor-1",
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: { instanceDepartmentId: "dept-1" },
      data: {
        name: "Sales",
        nameKey: "sales",
        status: "inactive",
        updatedByUserId: "actor-1",
      },
    });
  });
});

describe("formatInstanceDepartmentInUseMessage", () => {
  it("pluralizes employees, job titles, and entities", () => {
    expect(formatInstanceDepartmentInUseMessage({ employees: 2, jobRoles: 3, entities: 2 })).toBe(
      "Cannot delete: this department is linked to 2 employees and 3 job titles across 2 entities. Reassign those records first.",
    );
  });

  it("uses singular forms when counts are one", () => {
    expect(formatInstanceDepartmentInUseMessage({ employees: 1, jobRoles: 1, entities: 1 })).toBe(
      "Cannot delete: this department is linked to 1 employee and 1 job title across 1 entity. Reassign those records first.",
    );
  });
});

describe("deleteInstanceDepartmentIfAllowed", () => {
  it("aggregates linked usage across replicas in parallel and blocks delete", async () => {
    countDeps
      .mockResolvedValueOnce({ employees: 1, jobRoles: 0, total: 1 })
      .mockResolvedValueOnce({ employees: 0, jobRoles: 2, total: 2 });
    const findMany = vi.fn().mockResolvedValue([
      { id: "rep-1", organizationId: "org-1" },
      { id: "rep-2", organizationId: "org-2" },
    ]);
    const deleteMany = vi.fn();
    const deleteOne = vi.fn();
    const tx = {
      department: { findMany, deleteMany },
      instanceDepartment: { delete: deleteOne },
    } as never;

    const result = await deleteInstanceDepartmentIfAllowed(tx, "inst-1");

    expect(countDeps).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      ok: false,
      message:
        "Cannot delete: this department is linked to 1 employee and 2 job titles across 2 entities. Reassign those records first.",
      dependencies: { employees: 1, jobRoles: 2, total: 3, entities: 2 },
    });
    expect(deleteMany).not.toHaveBeenCalled();
    expect(deleteOne).not.toHaveBeenCalled();
  });

  it("deletes replicas and catalog when nothing is linked", async () => {
    countDeps.mockResolvedValue({ employees: 0, jobRoles: 0, total: 0 });
    const findMany = vi.fn().mockResolvedValue([{ id: "rep-1", organizationId: "org-1" }]);
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const deleteOne = vi.fn().mockResolvedValue({});
    const tx = {
      department: { findMany, deleteMany },
      instanceDepartment: { delete: deleteOne },
    } as never;

    const result = await deleteInstanceDepartmentIfAllowed(tx, "inst-1");

    expect(result).toEqual({ ok: true });
    expect(deleteMany).toHaveBeenCalledWith({ where: { instanceDepartmentId: "inst-1" } });
    expect(deleteOne).toHaveBeenCalledWith({ where: { id: "inst-1" } });
  });
});
