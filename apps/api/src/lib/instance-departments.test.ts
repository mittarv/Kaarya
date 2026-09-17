import { describe, expect, it, vi } from "vitest";
import { syncReplicasForInstanceDepartment } from "./instance-departments.js";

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
