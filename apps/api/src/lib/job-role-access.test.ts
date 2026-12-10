import { describe, expect, it } from "vitest";
import { combineMemberPermissions } from "./job-role-access.js";
import { HR_ADMIN_EXCLUDED_PERMISSIONS } from "./permissions.js";

describe("combineMemberPermissions", () => {
  it("merges finance role grants with job-title grants", () => {
    const granted = combineMemberPermissions({
      roleSlug: "finance",
      rolePermissions: ["payroll.view", "company.read"],
      designationName: "Accountant",
      designationPermissions: ["leave.approve", "audit.view"],
    });
    expect(granted).toEqual(
      expect.arrayContaining(["payroll.view", "company.read", "leave.approve", "audit.view"]),
    );
  });

  it("does not merge job-title grants into org admin", () => {
    const granted = combineMemberPermissions({
      roleSlug: "org_admin",
      rolePermissions: ["audit.view"],
      designationName: "HR Admin",
      designationPermissions: ["leave.approve"],
    });
    expect(granted).toContain("audit.view");
    expect(granted).not.toContain("leave.approve");
  });

  it("gives an HR Admin title the HR template and drops elevated grants from the title", () => {
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: [],
      designationName: "HR Admin",
      designationPermissions: [
        "people.read",
        "audit.view",
        "settings.manage",
        "sensitivity.manage",
      ],
    });
    expect(granted).toEqual(
      expect.arrayContaining(["people.read", "leave.approve", "attendance.approve"]),
    );
    for (const permission of HR_ADMIN_EXCLUDED_PERMISSIONS) {
      expect(granted).not.toContain(permission);
    }
  });

  it("drops elevated grants from the hr role even when the job title is not HR Admin", () => {
    const granted = combineMemberPermissions({
      roleSlug: "hr",
      rolePermissions: ["dashboard.view", "audit.export", "roles.manage"],
      designationName: "People Partner",
      designationPermissions: ["company.manage"],
    });
    expect(granted).toContain("people.read");
    for (const permission of HR_ADMIN_EXCLUDED_PERMISSIONS) {
      expect(granted).not.toContain(permission);
    }
  });

  it("does not give a member finance access unless the job title grants it", () => {
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: ["compensation.view", "reimbursement.claims.finance_approve"],
      designationName: "Engineer",
      designationPermissions: ["people.read"],
    });
    expect(granted).not.toContain("compensation.view");
    expect(granted).not.toContain("reimbursement.claims.finance_approve");
    expect(granted).toContain("compensation.self.view");
  });

  it("keeps finance access when the job title grants it", () => {
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: [],
      designationName: "Accountant",
      designationPermissions: ["compensation.view", "reimbursement.disbursement.manage"],
    });
    expect(granted).toContain("compensation.view");
    expect(granted).toContain("reimbursement.disbursement.manage");
    expect(granted).not.toContain("reimbursement.claims.review");
  });

  it("keeps a member on job-title grants alone", () => {
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: ["payroll.view"],
      designationName: "Engineer",
      designationPermissions: ["people.read"],
    });
    expect(granted).toContain("people.read");
    expect(granted).not.toContain("payroll.view");
    expect(granted).not.toContain("audit.view");
  });
});
