-- HRMS-71: Notice Period Policy
CREATE TABLE `hrms_ce_exit_notice_policies` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `defaultNoticeDays` INTEGER NOT NULL DEFAULT 30,
    `rulesJson` JSON NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_exit_notice_policies_organizationId_key`(`organizationId`),
    INDEX `hrms_ce_exit_notice_policies_organizationId_status_idx`(`organizationId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_exit_notice_policies` ADD CONSTRAINT `hrms_ce_exit_notice_policies_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
