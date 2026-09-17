-- HRMS-53: Exit Case Management (Voluntary Exit & Offboarding)
CREATE TABLE `hrms_ce_exit_cases` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `exitType` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
    `lastWorkingDay` DATE NULL,
    `noticeApplicable` BOOLEAN NOT NULL DEFAULT true,
    `noticeDays` INTEGER NULL,
    `initiatedByMembershipId` VARCHAR(191) NOT NULL,
    `acknowledgedByMembershipId` VARCHAR(191) NULL,
    `acknowledgedAt` DATETIME(3) NULL,
    `closedByMembershipId` VARCHAR(191) NULL,
    `closedAt` DATETIME(3) NULL,
    `fieldConfigVersion` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_exit_cases_organizationId_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_exit_cases_organizationId_membershipId_idx`(`organizationId`, `membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_exit_field_definitions` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `fieldType` VARCHAR(191) NOT NULL,
    `appliesTo` VARCHAR(191) NOT NULL DEFAULT 'both',
    `required` BOOLEAN NOT NULL DEFAULT false,
    `optionsJson` JSON NULL,
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'operations',
    `isLocked` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `displayOrder` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_exit_field_definitions_organizationId_key_key`(`organizationId`, `key`),
    INDEX `hrms_ce_exit_field_definitions_organizationId_appliesTo_isActive_idx`(`organizationId`, `appliesTo`, `isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_exit_field_values` (
    `id` VARCHAR(191) NOT NULL,
    `exitCaseId` VARCHAR(191) NOT NULL,
    `fieldDefinitionId` VARCHAR(191) NOT NULL,
    `valueText` TEXT NULL,
    `valueNumber` DECIMAL(12, 2) NULL,
    `valueDate` DATE NULL,
    `valueBool` BOOLEAN NULL,
    `documentId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_exit_field_values_exitCaseId_fieldDefinitionId_key`(`exitCaseId`, `fieldDefinitionId`),
    INDEX `hrms_ce_exit_field_values_fieldDefinitionId_idx`(`fieldDefinitionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_exit_cases` ADD CONSTRAINT `hrms_ce_exit_cases_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_cases` ADD CONSTRAINT `hrms_ce_exit_cases_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_cases` ADD CONSTRAINT `hrms_ce_exit_cases_initiatedByMembershipId_fkey` FOREIGN KEY (`initiatedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_cases` ADD CONSTRAINT `hrms_ce_exit_cases_acknowledgedByMembershipId_fkey` FOREIGN KEY (`acknowledgedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_cases` ADD CONSTRAINT `hrms_ce_exit_cases_closedByMembershipId_fkey` FOREIGN KEY (`closedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_field_definitions` ADD CONSTRAINT `hrms_ce_exit_field_definitions_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_field_values` ADD CONSTRAINT `hrms_ce_exit_field_values_exitCaseId_fkey` FOREIGN KEY (`exitCaseId`) REFERENCES `hrms_ce_exit_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_field_values` ADD CONSTRAINT `hrms_ce_exit_field_values_fieldDefinitionId_fkey` FOREIGN KEY (`fieldDefinitionId`) REFERENCES `hrms_ce_exit_field_definitions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_field_values` ADD CONSTRAINT `hrms_ce_exit_field_values_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `hrms_ce_employee_documents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_clearance_runs` ADD CONSTRAINT `hrms_ce_exit_clearance_runs_exitCaseId_fkey` FOREIGN KEY (`exitCaseId`) REFERENCES `hrms_ce_exit_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_settlements` ADD CONSTRAINT `hrms_ce_exit_settlements_exitCaseId_fkey` FOREIGN KEY (`exitCaseId`) REFERENCES `hrms_ce_exit_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
