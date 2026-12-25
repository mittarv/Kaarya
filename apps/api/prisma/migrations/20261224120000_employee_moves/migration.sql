-- CreateTable
CREATE TABLE `hrms_ce_employee_moves` (
    `id` CHAR(36) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `fromMembershipId` VARCHAR(191) NOT NULL,
    `fromOrganizationId` VARCHAR(191) NOT NULL,
    `toMembershipId` VARCHAR(191) NOT NULL,
    `toOrganizationId` VARCHAR(191) NOT NULL,
    `effectiveOn` DATE NOT NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_employee_moves_userId_fkey`(`userId`),
    INDEX `hrms_ce_employee_moves_toMembershipId_idx`(`toMembershipId`),
    INDEX `hrms_ce_employee_moves_from_org_idx`(`fromOrganizationId`, `effectiveOn`),
    INDEX `hrms_ce_employee_moves_to_org_idx`(`toOrganizationId`, `effectiveOn`),
    UNIQUE INDEX `hrms_ce_employee_moves_from_date_key`(`fromMembershipId`, `effectiveOn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_moves` ADD CONSTRAINT `hrms_ce_employee_moves_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_moves` ADD CONSTRAINT `hrms_ce_employee_moves_fromMembershipId_fkey` FOREIGN KEY (`fromMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_moves` ADD CONSTRAINT `hrms_ce_employee_moves_fromOrganizationId_fkey` FOREIGN KEY (`fromOrganizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_moves` ADD CONSTRAINT `hrms_ce_employee_moves_toMembershipId_fkey` FOREIGN KEY (`toMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_moves` ADD CONSTRAINT `hrms_ce_employee_moves_toOrganizationId_fkey` FOREIGN KEY (`toOrganizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing entities get the new permission for the two roles that hold it by default.
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'people.move', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'people.move'
  );
