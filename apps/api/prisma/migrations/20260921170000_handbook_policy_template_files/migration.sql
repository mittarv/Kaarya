-- Organization handbook template versions: file upload support.

ALTER TABLE `hrms_ce_handbook_policy_template_versions`
  ADD COLUMN `fileName` VARCHAR(191) NULL,
  ADD COLUMN `mimeType` VARCHAR(191) NULL,
  ADD COLUMN `fileSize` INT NULL,
  ADD COLUMN `storageKey` VARCHAR(191) NULL;
