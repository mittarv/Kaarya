import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveDepartmentEdit } from "./department-edit";

describe("saveDepartmentEdit", () => {
  const input = {
    endpoint: "/api/org/departments",
    departmentId: "dept-1",
    originalName: "Engineering",
    originalStatus: "inactive" as const,
    originalHeadEmployeeId: "member-1",
    name: "Product Engineering",
    headEmployeeId: "member-2",
  };

  it("renames an inactive department without changing its status or existing head before PATCH", async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    const result = await saveDepartmentEdit({
      ...input,
      request: async (path, method, body) => {
        calls.push({ path, method, body });
        return { data: { name: input.name, headEmployeeId: input.headEmployeeId } };
      },
    });

    assert.deepEqual(calls, [
      {
        path: "/api/org/departments/dept-1",
        method: "PUT",
        body: {
          name: input.name,
          status: "inactive",
          headEmployeeId: "member-1",
        },
      },
      {
        path: "/api/org/departments/dept-1/head",
        method: "PATCH",
        body: { headEmployeeId: "member-2" },
      },
    ]);
    assert.equal(result.nameError, null);
  });

  it("preserves the old head if the subsequent head update fails", async () => {
    const calls: Array<{ method: string; body: unknown }> = [];
    await assert.rejects(
      saveDepartmentEdit({
        ...input,
        request: async (_path, method, body) => {
          calls.push({ method, body });
          if (method === "PATCH") throw new Error("Head update failed");
          return { data: { name: input.name, headEmployeeId: input.originalHeadEmployeeId } };
        },
      }),
      /Head update failed/,
    );
    assert.deepEqual(calls[0], {
      method: "PUT",
      body: {
        name: input.name,
        status: "inactive",
        headEmployeeId: "member-1",
      },
    });
  });

  it("still saves the head and reports the name error when renaming is locked", async () => {
    const calls: string[] = [];
    const result = await saveDepartmentEdit({
      ...input,
      request: async (path) => {
        calls.push(path);
        if (path === "/api/org/departments/dept-1") {
          throw new Error("Departments are managed in Organization Structure.");
        }
        return { data: { name: input.originalName, headEmployeeId: input.headEmployeeId } };
      },
    });

    assert.deepEqual(calls, ["/api/org/departments/dept-1", "/api/org/departments/dept-1/head"]);
    assert.equal(result.nameError, "Departments are managed in Organization Structure.");
    assert.equal(result.data.headEmployeeId, "member-2");
  });
});
