-- Preserve access to the reimbursement feature for entities that already had
-- reimbursement settings when the feature moves out of Payroll.
INSERT INTO `hrms_ce_organization_modules`
  (`id`, `organizationId`, `moduleId`, `enabled`, `employeeAccess`, `createdAt`)
SELECT
  UUID(), settings.`entityId`, 'reimbursements', TRUE, TRUE, CURRENT_TIMESTAMP(3)
FROM `hrms_ce_reimbursement_settings` settings
LEFT JOIN `hrms_ce_organization_modules` existing
  ON existing.`organizationId` = settings.`entityId`
  AND existing.`moduleId` = 'reimbursements'
WHERE existing.`id` IS NULL;
