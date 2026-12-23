-- AlterTable
ALTER TABLE `hrms_ce_salary_components` ADD COLUMN `tdsSettings` JSON NULL;

-- AlterTable
ALTER TABLE `hrms_ce_payslips` ADD COLUMN `tds` JSON NULL;

-- CreateTable
CREATE TABLE `hrms_ce_employee_tds` (
    `id` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `taxYear` INTEGER NOT NULL,
    `details` JSON NOT NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdByName` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_employee_tds_member_year_idx`(`entityId`, `membershipId`, `taxYear`, `createdAt`),
    INDEX `hrms_ce_employee_tds_membershipId_fkey`(`membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_tds` ADD CONSTRAINT `hrms_ce_employee_tds_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_tds` ADD CONSTRAINT `hrms_ce_employee_tds_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
