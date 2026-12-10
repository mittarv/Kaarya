-- Offboarding fields used by employee deactivate/reactivate flows.
ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `lastWorkingDay` DATE NULL,
  ADD COLUMN `offboardNote` VARCHAR(500) NULL;
