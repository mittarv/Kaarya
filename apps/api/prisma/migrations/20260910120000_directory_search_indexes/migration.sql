-- Directory / search aids (index-only; no new columns).
-- employeeNumber search is already covered by the unique (organizationId, employeeNumber) index.
CREATE INDEX `hrms_ce_memberships_org_status_dept_idx`
  ON `hrms_ce_memberships` (`organizationId`, `employmentStatus`, `departmentId`);
CREATE INDEX `hrms_ce_memberships_org_designation_idx`
  ON `hrms_ce_memberships` (`organizationId`, `designationId`);
