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

  it("does not audit someone else revealing a value either", async () => {
    const create = vi.fn().mockResolvedValue({ id: "log" });
    await logSensitiveRead({ auditLog: { create } } as never, {
      ...input,
      viewerUserId: "admin",
      subjectUserId: "employee",
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("writeAuditLog", () => {
  it("logs changes but not exports or reveals", async () => {
    const create = vi.fn().mockResolvedValue({ id: "log" });
    const db = { auditLog: { create } } as never;
    const base = { organizationId: "org", entityType: "payroll_run", entityId: "r1" };
    await writeAuditLog(db, { ...base, action: "EXPORT", description: "Downloaded payslips." });
    await writeAuditLog(db, { ...base, action: "REVEAL", description: "Revealed PAN." });
    expect(create).not.toHaveBeenCalled();
    await writeAuditLog(db, { ...base, action: "CREATE", description: "Started payroll." });
    expect(create).toHaveBeenCalledOnce();
  });
});
