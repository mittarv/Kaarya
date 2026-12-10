-- Per-department clearance is out of MVP; one org-wide checklist only.
ALTER TABLE `hrms_ce_exit_clearance_templates` DROP COLUMN `departmentId`;
