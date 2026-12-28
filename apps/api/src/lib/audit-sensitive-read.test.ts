import { describe, expect, it, vi } from "vitest";
import { logSensitiveRead, writeAuditLog } from "./audit.js";

const input = {
  organizationId: "org",
  actorUserId: "admin",
  source: "reveal" as const,
  entityType: "employee_field",
  entityId: "m1:profile.uan",
  fieldKeys: ["profile.uan"],
  description: "Revealed sensitive field profile.uan.",
};

describe("logSensitiveRead", () => {
  it("does not audit an owner reading their own record", async () => {
    const create = vi.fn();
    await logSensitiveRead({ auditLog: { create } } as never, {
      ...input,
      viewerUserId: "u1",
      subjectUserId: "u1",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("records a non-owner read without the field value", async () => {
    const create = vi.fn().mockResolvedValue({ id: "log" });
    await logSensitiveRead({ auditLog: { create } } as never, {
      ...input,
      viewerUserId: "admin",
      subjectUserId: "employee",
    });
    expect(create).toHaveBeenCalledOnce();
    const data = create.mock.calls[0]?.[0].data as { action: string; changedFields: string[] };
    expect(data.action).toBe("REVEAL");
    expect(data.changedFields).toEqual(["profile.uan"]);
    expect(JSON.stringify(data)).not.toContain("secret-value");
  });
});

describe("writeAuditLog", () => {
  it("records exports, which change no fields", async () => {
    const create = vi.fn().mockResolvedValue({ id: "log" });
    await writeAuditLog({ auditLog: { create } } as never, {
      organizationId: "org",
      entityType: "payroll_run",
      entityId: "r1",
      action: "EXPORT",
      description: "Downloaded payslips.",
    });
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0].data.action).toBe("EXPORT");
  });

  it.each([
    ["an update that only has a description", undefined, 1],
    ["an update that changed a field", ["name"], 1],
    ["an update whose comparison found no change", [], 0],
  ])("handles %s", async (_name, changedFields, writes) => {
    const create = vi.fn().mockResolvedValue({ id: "log" });
    await writeAuditLog({ auditLog: { create } } as never, {
      organizationId: "org",
      entityType: "leave_request",
      entityId: "l1",
      action: "UPDATE",
      description: "Approved leave request (2 days).",
      changedFields,
    });
    expect(create).toHaveBeenCalledTimes(writes);
  });
});
