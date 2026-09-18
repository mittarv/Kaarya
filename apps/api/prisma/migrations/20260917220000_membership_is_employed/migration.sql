-- Org admins can operate an entity without being on the employee roster until onboarded.
ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `isEmployed` BOOLEAN NOT NULL DEFAULT true;

-- Existing org admins without a job title were operators, not roster employees.
UPDATE `hrms_ce_memberships`
SET `isEmployed` = false
WHERE `roleSlug` = 'org_admin' AND `designationId` IS NULL;

CREATE INDEX `hrms_ce_memberships_organizationId_isEmployed_idx`
  ON `hrms_ce_memberships`(`organizationId`, `isEmployed`);
