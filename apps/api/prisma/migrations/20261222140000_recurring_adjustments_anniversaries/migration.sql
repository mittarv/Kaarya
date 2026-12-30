-- AlterTable
ALTER TABLE `hrms_ce_organizations` ADD COLUMN `anniversaryAlertMonths` JSON NULL;

-- CreateTable
CREATE TABLE `hrms_ce_payroll_recurring_adjustments` (
    `id` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `taxable` BOOLEAN NOT NULL DEFAULT true,
    `totalMonths` INTEGER NOT NULL,
    `startsFrom` CHAR(7) NOT NULL,
    `stoppedAt` DATETIME(3) NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_payroll_recurring_adj_member_idx`(`entityId`, `membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `hrms_ce_payslip_adjustments` ADD COLUMN `recurringId` CHAR(36) NULL,
    ADD COLUMN `instalment` INTEGER NULL,
    ADD COLUMN `instalments` INTEGER NULL;

-- CreateIndex
CREATE INDEX `hrms_ce_payslip_adjustments_recurring_idx` ON `hrms_ce_payslip_adjustments`(`recurringId`);

-- AddForeignKey
ALTER TABLE `hrms_ce_payslip_adjustments` ADD CONSTRAINT `hrms_ce_payslip_adjustments_recurringId_fkey` FOREIGN KEY (`recurringId`) REFERENCES `hrms_ce_payroll_recurring_adjustments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
