-- AlterTable
ALTER TABLE `hrms_ce_organizations`
    ADD COLUMN `legalName` VARCHAR(191) NULL,
    ADD COLUMN `logoUrl` VARCHAR(512) NULL,
    ADD COLUMN `industry` VARCHAR(191) NULL,
    ADD COLUMN `website` VARCHAR(191) NULL,
    ADD COLUMN `phone` VARCHAR(191) NULL,
    ADD COLUMN `timezone` VARCHAR(191) NULL DEFAULT 'Asia/Kolkata',
    ADD COLUMN `currency` VARCHAR(8) NULL DEFAULT 'INR',
    ADD COLUMN `country` VARCHAR(191) NULL,
    ADD COLUMN `city` VARCHAR(191) NULL,
    ADD COLUMN `addressLine1` VARCHAR(191) NULL,
    ADD COLUMN `addressLine2` VARCHAR(191) NULL,
    ADD COLUMN `postalCode` VARCHAR(32) NULL,
    ADD COLUMN `taxId` VARCHAR(191) NULL,
    ADD COLUMN `registrationNumber` VARCHAR(191) NULL,
    ADD COLUMN `fiscalYearStartMonth` INTEGER NULL,
    ADD COLUMN `onboardingComplete` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `hrms_ce_organization_modules`
    ADD COLUMN `employeeAccess` BOOLEAN NOT NULL DEFAULT false;

UPDATE `hrms_ce_organization_modules`
SET `employeeAccess` = true
WHERE `moduleId` IN ('employees', 'leave', 'attendance', 'knowledge', 'rewards');

-- CreateTable
CREATE TABLE `hrms_ce_departments` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NULL,
    `description` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_departments_organizationId_name_key`(`organizationId`, `name`),
    INDEX `hrms_ce_departments_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_salary_grades` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NULL,
    `minAmount` INTEGER NULL,
    `maxAmount` INTEGER NULL,
    `currency` VARCHAR(191) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `description` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_salary_grades_organizationId_name_key`(`organizationId`, `name`),
    INDEX `hrms_ce_salary_grades_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_designations` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `departmentId` VARCHAR(191) NULL,
    `salaryGradeId` VARCHAR(191) NULL,
    `description` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_designations_organizationId_name_key`(`organizationId`, `name`),
    INDEX `hrms_ce_designations_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_departments` ADD CONSTRAINT `hrms_ce_departments_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_grades` ADD CONSTRAINT `hrms_ce_salary_grades_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_designations` ADD CONSTRAINT `hrms_ce_designations_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_designations` ADD CONSTRAINT `hrms_ce_designations_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `hrms_ce_departments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_designations` ADD CONSTRAINT `hrms_ce_designations_salaryGradeId_fkey` FOREIGN KEY (`salaryGradeId`) REFERENCES `hrms_ce_salary_grades`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
