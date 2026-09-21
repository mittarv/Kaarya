-- HRMS-42: Company & Policies (handbook policies, announcements)
-- Index/constraint names kept under MySQL's 64-char limit.

CREATE TABLE `hrms_ce_company_policies` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `titleKey` VARCHAR(220) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `currentVersionId` VARCHAR(191) NULL,
  `createdByUserId` VARCHAR(191) NULL,
  `updatedByUserId` VARCHAR(191) NULL,
  `deletedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `deletedAt` DATETIME(3) NULL,
  UNIQUE INDEX `hrms_ce_policies_org_title_key`(`organizationId`, `titleKey`),
  INDEX `hrms_ce_policies_org_status_idx`(`organizationId`, `status`),
  INDEX `hrms_ce_policies_org_deleted_idx`(`organizationId`, `deletedAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_company_policy_versions` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `policyId` VARCHAR(191) NOT NULL,
  `versionLabel` VARCHAR(40) NOT NULL,
  `effectiveOn` DATE NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
  `requiresAcknowledgement` BOOLEAN NOT NULL DEFAULT false,
  `body` TEXT NULL,
  `fileName` VARCHAR(191) NULL,
  `mimeType` VARCHAR(191) NULL,
  `fileSize` INTEGER NULL,
  `storageKey` VARCHAR(191) NULL,
  `publishedAt` DATETIME(3) NULL,
  `scheduledFor` DATETIME(3) NULL,
  `createdByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_policy_versions_label`(`policyId`, `versionLabel`),
  INDEX `hrms_ce_policy_versions_org_status`(`organizationId`, `status`),
  INDEX `hrms_ce_policy_versions_policy_idx`(`policyId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_company_policy_targets` (
  `id` VARCHAR(191) NOT NULL,
  `policyId` VARCHAR(191) NOT NULL,
  `targetType` VARCHAR(32) NOT NULL,
  `targetValue` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `hrms_ce_policy_targets_unique`(`policyId`, `targetType`, `targetValue`),
  INDEX `hrms_ce_policy_targets_policy_idx`(`policyId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_company_policy_acknowledgements` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `policyId` VARCHAR(191) NOT NULL,
  `policyVersionId` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
  `acknowledgedAt` DATETIME(3) NULL,
  `effectiveOnSnapshot` DATE NULL,
  `source` VARCHAR(64) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_policy_acks_member_version`(`membershipId`, `policyVersionId`),
  INDEX `hrms_ce_policy_acks_org_ver_status`(`organizationId`, `policyVersionId`, `status`),
  INDEX `hrms_ce_policy_acks_policy_idx`(`policyId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_announcements` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `content` TEXT NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
  `publishedAt` DATETIME(3) NULL,
  `scheduledFor` DATETIME(3) NULL,
  `createdByUserId` VARCHAR(191) NULL,
  `updatedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_announcements_org_status_idx`(`organizationId`, `status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_announcement_targets` (
  `id` VARCHAR(191) NOT NULL,
  `announcementId` VARCHAR(191) NOT NULL,
  `targetType` VARCHAR(32) NOT NULL,
  `targetValue` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `hrms_ce_ann_targets_unique`(`announcementId`, `targetType`, `targetValue`),
  INDEX `hrms_ce_ann_targets_ann_idx`(`announcementId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_announcement_reads` (
  `id` VARCHAR(191) NOT NULL,
  `announcementId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reaction` VARCHAR(32) NULL,
  UNIQUE INDEX `hrms_ce_ann_reads_unique`(`announcementId`, `membershipId`),
  INDEX `hrms_ce_ann_reads_member_idx`(`membershipId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_company_policies`
  ADD CONSTRAINT `hrms_ce_policies_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_versions`
  ADD CONSTRAINT `hrms_ce_policy_versions_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_versions`
  ADD CONSTRAINT `hrms_ce_policy_versions_policy_fkey`
  FOREIGN KEY (`policyId`) REFERENCES `hrms_ce_company_policies`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_targets`
  ADD CONSTRAINT `hrms_ce_policy_targets_policy_fkey`
  FOREIGN KEY (`policyId`) REFERENCES `hrms_ce_company_policies`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_acknowledgements`
  ADD CONSTRAINT `hrms_ce_policy_acks_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_acknowledgements`
  ADD CONSTRAINT `hrms_ce_policy_acks_member_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_acknowledgements`
  ADD CONSTRAINT `hrms_ce_policy_acks_policy_fkey`
  FOREIGN KEY (`policyId`) REFERENCES `hrms_ce_company_policies`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_company_policy_acknowledgements`
  ADD CONSTRAINT `hrms_ce_policy_acks_version_fkey`
  FOREIGN KEY (`policyVersionId`) REFERENCES `hrms_ce_company_policy_versions`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcements`
  ADD CONSTRAINT `hrms_ce_announcements_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcement_targets`
  ADD CONSTRAINT `hrms_ce_ann_targets_ann_fkey`
  FOREIGN KEY (`announcementId`) REFERENCES `hrms_ce_announcements`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcement_reads`
  ADD CONSTRAINT `hrms_ce_ann_reads_ann_fkey`
  FOREIGN KEY (`announcementId`) REFERENCES `hrms_ce_announcements`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_announcement_reads`
  ADD CONSTRAINT `hrms_ce_ann_reads_member_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
