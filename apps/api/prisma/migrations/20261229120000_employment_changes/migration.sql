-- A shift for each employee type. A change of type puts the person on it.
ALTER TABLE `hrms_ce_employee_types` ADD COLUMN `defaultShiftTypeId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `hrms_ce_employee_types_defaultShiftTypeId_idx` ON `hrms_ce_employee_types`(`defaultShiftTypeId`);

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_types` ADD CONSTRAINT `hrms_ce_employee_types_defaultShiftTypeId_fkey` FOREIGN KEY (`defaultShiftTypeId`) REFERENCES `hrms_ce_shift_types`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Each change of someone's employee type, waiting for its date, applied or cancelled.
CREATE TABLE `hrms_ce_employment_changes` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `effectiveOn` DATE NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'scheduled',
    `pendingKey` VARCHAR(191) NULL,
    `employmentType` VARCHAR(191) NOT NULL,
    `designationId` VARCHAR(191) NULL,
    `leaveTreatment` VARCHAR(16) NOT NULL,
    `leaveTargets` JSON NOT NULL,
    `reason` VARCHAR(500) NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,
    `failure` VARCHAR(500) NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `appliedAt` DATETIME(3) NULL,

    INDEX `hrms_ce_employment_changes_due_idx`(`status`, `effectiveOn`),
    INDEX `hrms_ce_employment_changes_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_employment_changes_member_idx`(`membershipId`, `effectiveOn`),
    UNIQUE INDEX `hrms_ce_employment_changes_pendingKey_key`(`pendingKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employment_changes` ADD CONSTRAINT `hrms_ce_employment_changes_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employment_changes` ADD CONSTRAINT `hrms_ce_employment_changes_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing entities get the new permission for Entity Admin only.
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'people.change_type', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` = 'org_admin'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'people.change_type'
  );
