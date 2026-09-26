CREATE TABLE `hrms_ce_instance_job_titles` (
    `id` VARCHAR(191) NOT NULL,
    `instanceDepartmentId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_job_titles_dept_name_key`(`instanceDepartmentId`, `nameKey`),
    INDEX `hrms_ce_instance_job_titles_instanceDepartmentId_idx`(`instanceDepartmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_instance_levels` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `description` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_levels_nameKey_key`(`nameKey`),
    UNIQUE INDEX `hrms_ce_instance_levels_codeKey_key`(`codeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_instance_employee_types` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NULL,
    `description` VARCHAR(191) NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_employee_types_nameKey_key`(`nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_instance_cost_centers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_cost_centers_nameKey_key`(`nameKey`),
    UNIQUE INDEX `hrms_ce_instance_cost_centers_codeKey_key`(`codeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_instance_revenue_centers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_revenue_centers_nameKey_key`(`nameKey`),
    UNIQUE INDEX `hrms_ce_instance_revenue_centers_codeKey_key`(`codeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_instance_job_titles`
    ADD CONSTRAINT `hrms_ce_instance_job_titles_instanceDepartmentId_fkey`
    FOREIGN KEY (`instanceDepartmentId`) REFERENCES `hrms_ce_instance_departments`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_designations` ADD COLUMN `instanceJobTitleId` VARCHAR(191) NULL;
CREATE INDEX `hrms_ce_designations_instanceJobTitleId_idx` ON `hrms_ce_designations`(`instanceJobTitleId`);
ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_instanceJobTitleId_fkey`
    FOREIGN KEY (`instanceJobTitleId`) REFERENCES `hrms_ce_instance_job_titles`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_salary_grades` ADD COLUMN `instanceLevelId` VARCHAR(191) NULL;
CREATE INDEX `hrms_ce_salary_grades_instanceLevelId_idx` ON `hrms_ce_salary_grades`(`instanceLevelId`);
ALTER TABLE `hrms_ce_salary_grades`
    ADD CONSTRAINT `hrms_ce_salary_grades_instanceLevelId_fkey`
    FOREIGN KEY (`instanceLevelId`) REFERENCES `hrms_ce_instance_levels`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_employee_types` ADD COLUMN `instanceEmployeeTypeId` VARCHAR(191) NULL;
CREATE INDEX `hrms_ce_employee_types_instanceEmployeeTypeId_idx` ON `hrms_ce_employee_types`(`instanceEmployeeTypeId`);
ALTER TABLE `hrms_ce_employee_types`
    ADD CONSTRAINT `hrms_ce_employee_types_instanceEmployeeTypeId_fkey`
    FOREIGN KEY (`instanceEmployeeTypeId`) REFERENCES `hrms_ce_instance_employee_types`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_cost_centers` ADD COLUMN `instanceCostCenterId` VARCHAR(191) NULL;
CREATE INDEX `hrms_ce_cost_centers_instanceCostCenterId_idx` ON `hrms_ce_cost_centers`(`instanceCostCenterId`);
ALTER TABLE `hrms_ce_cost_centers`
    ADD CONSTRAINT `hrms_ce_cost_centers_instanceCostCenterId_fkey`
    FOREIGN KEY (`instanceCostCenterId`) REFERENCES `hrms_ce_instance_cost_centers`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_revenue_centers` ADD COLUMN `instanceRevenueCenterId` VARCHAR(191) NULL;
CREATE INDEX `hrms_ce_revenue_centers_instanceRevenueCenterId_idx` ON `hrms_ce_revenue_centers`(`instanceRevenueCenterId`);
ALTER TABLE `hrms_ce_revenue_centers`
    ADD CONSTRAINT `hrms_ce_revenue_centers_instanceRevenueCenterId_fkey`
    FOREIGN KEY (`instanceRevenueCenterId`) REFERENCES `hrms_ce_instance_revenue_centers`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;
