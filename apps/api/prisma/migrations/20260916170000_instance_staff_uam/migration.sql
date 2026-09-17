CREATE TABLE `hrms_ce_instance_staff` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `isOwner` BOOLEAN NOT NULL DEFAULT false,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_staff_userId_key`(`userId`),
    INDEX `hrms_ce_instance_staff_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_instance_staff_panels` (
    `id` VARCHAR(191) NOT NULL,
    `staffId` VARCHAR(191) NOT NULL,
    `panel` VARCHAR(64) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_staff_panels_staffId_panel_key`(`staffId`, `panel`),
    INDEX `hrms_ce_instance_staff_panels_staffId_idx`(`staffId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_instance_staff` ADD CONSTRAINT `hrms_ce_instance_staff_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_instance_staff` ADD CONSTRAINT `hrms_ce_instance_staff_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_instance_staff_panels` ADD CONSTRAINT `hrms_ce_instance_staff_panels_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `hrms_ce_instance_staff`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO `hrms_ce_instance_staff` (`id`, `userId`, `isOwner`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, true, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
FROM `hrms_ce_users`
WHERE `isPlatformSuperadmin` = true;

INSERT INTO `hrms_ce_instance_staff_panels` (`id`, `staffId`, `panel`)
SELECT UUID(), staff.`id`, panels.`panel`
FROM `hrms_ce_instance_staff` staff
CROSS JOIN (
    SELECT 'overview' AS `panel`
    UNION ALL SELECT 'email'
    UNION ALL SELECT 'authentication'
    UNION ALL SELECT 'calendars'
    UNION ALL SELECT 'organizations'
    UNION ALL SELECT 'uam'
) panels
WHERE staff.`isOwner` = true;
