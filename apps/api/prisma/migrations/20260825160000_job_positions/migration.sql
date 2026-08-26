-- CreateTable
CREATE TABLE `hrms_ce_job_positions` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `departmentId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `updatedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_job_positions_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_job_positions_departmentId_idx`(`departmentId`),
    UNIQUE INDEX `hrms_ce_job_positions_organizationId_departmentId_nameKey_key`(`organizationId`, `departmentId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_job_positions`
    ADD CONSTRAINT `hrms_ce_job_positions_organizationId_fkey`
    FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_job_positions`
    ADD CONSTRAINT `hrms_ce_job_positions_departmentId_fkey`
    FOREIGN KEY (`departmentId`) REFERENCES `hrms_ce_departments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_job_positions`
    ADD CONSTRAINT `hrms_ce_job_positions_createdByUserId_fkey`
    FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_job_positions`
    ADD CONSTRAINT `hrms_ce_job_positions_updatedByUserId_fkey`
    FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
