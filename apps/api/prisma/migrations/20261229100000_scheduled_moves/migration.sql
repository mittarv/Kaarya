-- Moves with a future first day wait here. They become employee moves on that day.
CREATE TABLE `hrms_ce_scheduled_moves` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `toOrganizationId` VARCHAR(191) NOT NULL,
    `effectiveOn` DATE NOT NULL,
    `request` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'scheduled',
    `pendingKey` VARCHAR(191) NULL,
    `failure` VARCHAR(500) NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_scheduled_moves_due_idx`(`status`, `effectiveOn`),
    INDEX `hrms_ce_scheduled_moves_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_scheduled_moves_membershipId_idx`(`membershipId`),
    INDEX `hrms_ce_scheduled_moves_toOrganizationId_idx`(`toOrganizationId`),
    UNIQUE INDEX `hrms_ce_scheduled_moves_pendingKey_key`(`pendingKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_scheduled_moves` ADD CONSTRAINT `hrms_ce_scheduled_moves_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_scheduled_moves` ADD CONSTRAINT `hrms_ce_scheduled_moves_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_scheduled_moves` ADD CONSTRAINT `hrms_ce_scheduled_moves_toOrganizationId_fkey` FOREIGN KEY (`toOrganizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
