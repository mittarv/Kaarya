ALTER TABLE `hrms_ce_announcements`
  ADD COLUMN `imageFileName` VARCHAR(255) NULL,
  ADD COLUMN `imageMimeType` VARCHAR(128) NULL,
  ADD COLUMN `imageFileSize` INTEGER NULL,
  ADD COLUMN `imageStorageKey` VARCHAR(191) NULL;
