CREATE TABLE `hrms_ce_announcement_exposures` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `announcementId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `firstShownAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `dismissedAt` DATETIME(3) NULL,
  UNIQUE INDEX `hrms_ce_ann_exposures_unique`(`announcementId`, `membershipId`),
  INDEX `hrms_ce_ann_exposures_member_idx`(`organizationId`, `membershipId`, `firstShownAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_announcement_exposures`
  ADD CONSTRAINT `hrms_ce_ann_exp_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcement_exposures`
  ADD CONSTRAINT `hrms_ce_ann_exp_ann_fkey`
  FOREIGN KEY (`announcementId`) REFERENCES `hrms_ce_announcements`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcement_exposures`
  ADD CONSTRAINT `hrms_ce_ann_exp_member_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcements`
  ADD COLUMN `expiresAt` DATETIME(3) NULL,
  ADD INDEX `hrms_ce_announcements_org_exp_idx`(`organizationId`, `status`, `expiresAt`);
