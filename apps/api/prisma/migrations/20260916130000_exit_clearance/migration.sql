-- HRMS-69: Exit Clearance Checklist
CREATE TABLE `hrms_ce_exit_clearance_templates` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `departmentId` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_exit_clearance_templates_organizationId_isActive_idx`(`organizationId`, `isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_exit_clearance_template_items` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `required` BOOLEAN NOT NULL DEFAULT true,
    `displayOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_exit_clearance_template_items_templateId_displayOrder_idx`(`templateId`, `displayOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_exit_clearance_runs` (
    `id` VARCHAR(191) NOT NULL,
    `exitCaseId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `completedAt` DATETIME(3) NULL,
    `completedByMembershipId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_exit_clearance_runs_exitCaseId_key`(`exitCaseId`),
    INDEX `hrms_ce_exit_clearance_runs_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_exit_clearance_items` (
    `id` VARCHAR(191) NOT NULL,
    `runId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `required` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `actorMembershipId` VARCHAR(191) NULL,
    `actionNote` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_exit_clearance_items_runId_status_idx`(`runId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_exit_clearance_templates` ADD CONSTRAINT `hrms_ce_exit_clearance_templates_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_clearance_template_items` ADD CONSTRAINT `hrms_ce_exit_clearance_template_items_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `hrms_ce_exit_clearance_templates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_clearance_runs` ADD CONSTRAINT `hrms_ce_exit_clearance_runs_completedByMembershipId_fkey` FOREIGN KEY (`completedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_clearance_items` ADD CONSTRAINT `hrms_ce_exit_clearance_items_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `hrms_ce_exit_clearance_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_exit_clearance_items` ADD CONSTRAINT `hrms_ce_exit_clearance_items_actorMembershipId_fkey` FOREIGN KEY (`actorMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
