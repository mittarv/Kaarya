import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveDepartmentHead } from "./department-edit";

describe("saveDepartmentHead", () => {
  for (const headEmployeeId of ["member-2", null]) {
    it(`sends only the head field when ${headEmployeeId ? "assigning" : "clearing"} the head`, async () => {
      const department = { id: "dept-1", name: "Engineering", headEmployeeId, status: "inactive" };
      const calls: Array<{ path: string; method?: string; body: unknown }> = [];
      const result = await saveDepartmentHead(department.id, headEmployeeId, async (path, init) => {
        calls.push({ path, method: init.method, body: JSON.parse(String(init.body)) });
        return { data: department };
      });

      assert.deepEqual(calls, [
        { path: "/api/org/departments/dept-1/head", method: "PATCH", body: { headEmployeeId } },
      ]);
      assert.deepEqual(result.data, department);
    });
  }

  it("surfaces a rejected assignment without trying a catalog write", async () => {
    const calls: string[] = [];
    await assert.rejects(
      saveDepartmentHead("dept-1", "member-2", async (path) => {
        calls.push(path);
        throw new Error("The employee is no longer eligible.");
      }),
      /no longer eligible/,
    );
    assert.deepEqual(calls, ["/api/org/departments/dept-1/head"]);
  });
});
