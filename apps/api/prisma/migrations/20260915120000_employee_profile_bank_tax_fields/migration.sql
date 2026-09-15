-- Schema had bank/tax/sensitivity columns since Operations PRD, but no migration shipped them.
-- Invite accept and profile reads fail with P2022 without these.

ALTER TABLE `hrms_ce_employee_profiles`
  ADD COLUMN `bankAccountNumber` VARCHAR(64) NULL,
  ADD COLUMN `governmentId` VARCHAR(64) NULL,
  ADD COLUMN `taxIdentifier` VARCHAR(64) NULL;

ALTER TABLE `hrms_ce_field_sensitivity_settings`
  ADD COLUMN `sensitivityLevel` VARCHAR(191) NOT NULL DEFAULT 'sensitive',
  ADD COLUMN `maskFirstN` INT NULL;
