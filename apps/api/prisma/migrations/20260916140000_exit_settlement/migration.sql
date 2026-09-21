-- HRMS-70: Exit Settlement
CREATE TABLE `hrms_ce_exit_settlements` (
    `id` VARCHAR(191) NOT NULL,
    `exitCaseId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'open',
    `notes` TEXT NULL,
    `amountsJson` JSON NULL,
    `completedAt` DATETIME(3) NULL,
    `completedByMembershipId` VARCHAR(191) NULL,
    `documentId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_exit_settlements_exitCaseId_key`(`exitCaseId`),
    INDEX `hrms_ce_exit_settlements_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_exit_settlements` ADD CONSTRAINT `hrms_ce_exit_settlements_completedByMembershipId_fkey` FOREIGN KEY (`completedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_settlements` ADD CONSTRAINT `hrms_ce_exit_settlements_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `hrms_ce_employee_documents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
