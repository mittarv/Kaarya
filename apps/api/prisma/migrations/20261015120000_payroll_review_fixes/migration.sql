-- AlterTable
ALTER TABLE `hrms_ce_payroll_runs` ADD COLUMN `closedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `hrms_ce_payslips` ADD COLUMN `unpaidLeaveDates` JSON NULL;

-- CreateTable
CREATE TABLE `hrms_ce_employment_stints` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `startedOn` DATE NULL,
    `endedOn` DATE NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_employment_stints_member_idx`(`membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employment_stints` ADD CONSTRAINT `hrms_ce_employment_stints_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
