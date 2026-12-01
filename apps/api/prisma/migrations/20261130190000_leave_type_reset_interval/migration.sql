-- AlterTable
ALTER TABLE `hrms_ce_leave_types`
  ADD COLUMN `resetIntervalDays` INTEGER NULL,
  ADD COLUMN `nextResetIntervalDays` INTEGER NULL,
  ADD COLUMN `nextResetSetOn` DATE NULL;
