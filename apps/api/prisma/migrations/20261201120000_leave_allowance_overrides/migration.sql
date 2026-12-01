CREATE TABLE `hrms_ce_leave_allowance_overrides` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `leaveTypeId` VARCHAR(191) NOT NULL,
    `scopeKind` VARCHAR(24) NOT NULL,
    `scopeId` VARCHAR(191) NOT NULL,
    `days` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_leave_allowance_scope_type_key`(`organizationId`, `scopeKind`, `scopeId`, `leaveTypeId`),
    INDEX `hrms_ce_leave_allowance_overrides_organizationId_leaveTypeId_idx`(`organizationId`, `leaveTypeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_leave_allowance_overrides` ADD CONSTRAINT `hrms_ce_leave_allowance_overrides_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_leave_allowance_overrides` ADD CONSTRAINT `hrms_ce_leave_allowance_overrides_leaveTypeId_fkey` FOREIGN KEY (`leaveTypeId`) REFERENCES `hrms_ce_leave_types`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
