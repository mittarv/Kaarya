import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveDepartmentEdit } from "./department-edit";

describe("saveDepartmentEdit", () => {
  const input = {
    endpoint: "/api/org/departments",
    departmentId: "dept-1",
    originalName: "Engineering",
    name: "Product Engineering",
    headEmployeeId: "member-2",
  };

  it("saves a new name and selected head through their separate routes", async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    const result = await saveDepartmentEdit({
      ...input,
      request: async (path, method, body) => {
        calls.push({ path, method, body });
        return { data: { name: input.name, headEmployeeId: input.headEmployeeId } };
      },
    });

    assert.deepEqual(calls, [
      { path: "/api/org/departments/dept-1", method: "PUT", body: { name: input.name } },
      {
        path: "/api/org/departments/dept-1/head",
        method: "PATCH",
        body: { headEmployeeId: "member-2" },
      },
    ]);
    assert.equal(result.nameError, null);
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
