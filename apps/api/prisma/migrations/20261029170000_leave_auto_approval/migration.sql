CREATE TABLE `hrms_ce_leave_settings` (
  `entityId` VARCHAR(191) NOT NULL,
  `autoApproval` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`entityId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_leave_settings`
  ADD CONSTRAINT `hrms_ce_leave_settings_entity_fkey`
  FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
