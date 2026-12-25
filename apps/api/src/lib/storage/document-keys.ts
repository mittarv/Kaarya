import path from "node:path";

export const employeeDocumentObjectKey = (
  organizationId: string,
  membershipId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "employees", membershipId, storageKey);

export const companyPolicyObjectKey = (
  organizationId: string,
  policyId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "company-policies", policyId, storageKey);

export const handbookPolicyObjectKey = (templateId: string, storageKey: string) =>
  path.posix.join("instance", "handbook-policies", templateId, storageKey);

export const compOffProofObjectKey = (
  organizationId: string,
  requestId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "comp-off", requestId, storageKey);

export const taxDocumentObjectKey = (organizationId: string, storageKey: string) =>
  path.posix.join("orgs", organizationId, "tax-documents", storageKey);

export const importedPayslipObjectKey = (
  organizationId: string,
  membershipId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "imported-payslips", membershipId, storageKey);

export const reimbursementReceiptObjectKey = (
  entityId: string,
  claimId: string,
  storageKey: string,
) => path.posix.join("entity", entityId, "reimbursement", claimId, storageKey);

export const employeeRequestAttachmentObjectKey = (
  organizationId: string,
  requestId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "employee-requests", requestId, storageKey);

export const announcementImageObjectKey = (
  organizationId: string,
  announcementId: string,
  storageKey: string,
) => path.posix.join("orgs", organizationId, "announcements", announcementId, storageKey);
