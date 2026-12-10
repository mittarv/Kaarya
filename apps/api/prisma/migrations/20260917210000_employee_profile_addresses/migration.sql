-- Optional permanent address + emergency contact address on employee profiles.
ALTER TABLE `hrms_ce_employee_profiles`
  ADD COLUMN `permanentAddressLine1` VARCHAR(191) NULL,
  ADD COLUMN `permanentAddressLine2` VARCHAR(191) NULL,
  ADD COLUMN `permanentCity` VARCHAR(191) NULL,
  ADD COLUMN `permanentState` VARCHAR(191) NULL,
  ADD COLUMN `permanentPostalCode` VARCHAR(191) NULL,
  ADD COLUMN `permanentCountry` VARCHAR(191) NULL,
  ADD COLUMN `emergencyContactAddress` VARCHAR(500) NULL;
