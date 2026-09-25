-- Align field sensitivity settings with Prisma schema (sensitivityLevel + maskFirstN).
-- These columns existed on custom field definitions but were never added to settings.

ALTER TABLE `hrms_ce_field_sensitivity_settings`
  ADD COLUMN `sensitivityLevel` VARCHAR(32) NOT NULL DEFAULT 'sensitive' AFTER `sensitive`,
  ADD COLUMN `maskFirstN` INT NULL AFTER `maskPattern`;
