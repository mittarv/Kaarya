-- CreateTable
CREATE TABLE `hrms_ce_salary_components` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `nameKey` VARCHAR(120) NOT NULL,
    `code` VARCHAR(64) NULL,
    `codeKey` VARCHAR(64) NULL,
    `componentType` VARCHAR(32) NOT NULL,
    `calculationMethod` VARCHAR(32) NOT NULL,
    `defaultPercent` DECIMAL(9, 4) NULL,
    `defaultAmount` DECIMAL(18, 2) NULL,
    `taxable` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `description` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_salary_components_organizationId_nameKey_key`(`organizationId`, `nameKey`),
    INDEX `hrms_ce_salary_components_organizationId_status_sortOrder_idx`(`organizationId`, `status`, `sortOrder`),
    INDEX `hrms_ce_salary_components_organizationId_componentType_idx`(`organizationId`, `componentType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_salary_templates` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `nameKey` VARCHAR(120) NOT NULL,
    `description` VARCHAR(500) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'draft',
    `currency` CHAR(3) NOT NULL,
    `salaryGradeId` VARCHAR(191) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_salary_templates_organizationId_nameKey_key`(`organizationId`, `nameKey`),
    INDEX `hrms_ce_salary_templates_organizationId_status_idx`(`organizationId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_salary_template_lines` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `componentId` VARCHAR(191) NOT NULL,
    `calculationMethod` VARCHAR(32) NOT NULL,
    `percent` DECIMAL(9, 4) NULL,
    `amount` DECIMAL(18, 2) NULL,
    `referenceComponentId` VARCHAR(191) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_salary_template_lines_templateId_componentId_key`(`templateId`, `componentId`),
    INDEX `hrms_ce_salary_template_lines_templateId_sortOrder_idx`(`templateId`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_compensations` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `templateNameSnapshot` VARCHAR(120) NOT NULL,
    `templateSnapshot` JSON NOT NULL,
    `annualCtc` DECIMAL(18, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `effectiveTo` DATE NULL,
    `status` VARCHAR(16) NOT NULL,
    `changeReason` VARCHAR(500) NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `supersedesId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `emp_comp_org_member_from_idx`(`organizationId`, `membershipId`, `effectiveFrom`),
    INDEX `hrms_ce_employee_compensations_membershipId_status_idx`(`membershipId`, `status`),
    INDEX `hrms_ce_employee_compensations_organizationId_status_idx`(`organizationId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_compensation_lines` (
    `id` VARCHAR(191) NOT NULL,
    `compensationId` VARCHAR(191) NOT NULL,
    `componentId` VARCHAR(191) NOT NULL,
    `componentNameSnapshot` VARCHAR(120) NOT NULL,
    `componentType` VARCHAR(32) NOT NULL,
    `calculationMethod` VARCHAR(32) NOT NULL,
    `percent` DECIMAL(9, 4) NULL,
    `referenceComponentId` VARCHAR(191) NULL,
    `annualAmount` DECIMAL(18, 2) NOT NULL,
    `taxable` BOOLEAN NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `hrms_ce_employee_compensation_lines_compensationId_sortOrder_idx`(`compensationId`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_components` ADD CONSTRAINT `hrms_ce_salary_components_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_templates` ADD CONSTRAINT `hrms_ce_salary_templates_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_templates` ADD CONSTRAINT `hrms_ce_salary_templates_salaryGradeId_fkey` FOREIGN KEY (`salaryGradeId`) REFERENCES `hrms_ce_salary_grades`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_template_lines` ADD CONSTRAINT `hrms_ce_salary_template_lines_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `hrms_ce_salary_templates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_template_lines` ADD CONSTRAINT `hrms_ce_salary_template_lines_componentId_fkey` FOREIGN KEY (`componentId`) REFERENCES `hrms_ce_salary_components`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_salary_template_lines` ADD CONSTRAINT `hrms_ce_salary_template_lines_referenceComponentId_fkey` FOREIGN KEY (`referenceComponentId`) REFERENCES `hrms_ce_salary_components`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensations` ADD CONSTRAINT `hrms_ce_employee_compensations_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensations` ADD CONSTRAINT `hrms_ce_employee_compensations_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensations` ADD CONSTRAINT `hrms_ce_employee_compensations_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `hrms_ce_salary_templates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensations` ADD CONSTRAINT `hrms_ce_employee_compensations_supersedesId_fkey` FOREIGN KEY (`supersedesId`) REFERENCES `hrms_ce_employee_compensations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensation_lines` ADD CONSTRAINT `hrms_ce_employee_compensation_lines_compensationId_fkey` FOREIGN KEY (`compensationId`) REFERENCES `hrms_ce_employee_compensations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensation_lines` ADD CONSTRAINT `hrms_ce_employee_compensation_lines_componentId_fkey` FOREIGN KEY (`componentId`) REFERENCES `hrms_ce_salary_components`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_compensation_lines` ADD CONSTRAINT `hrms_ce_employee_compensation_lines_referenceComponentId_fkey` FOREIGN KEY (`referenceComponentId`) REFERENCES `hrms_ce_salary_components`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
