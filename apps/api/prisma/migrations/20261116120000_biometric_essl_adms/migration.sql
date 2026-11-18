-- AlterTable
ALTER TABLE `hrms_ce_memberships` ADD COLUMN `biometricId` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `hrms_ce_attendance_segments` ADD COLUMN `source` VARCHAR(32) NOT NULL DEFAULT 'web';

-- CreateTable
CREATE TABLE `hrms_ce_biometric_devices` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `serialNumber` VARCHAR(64) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `location` VARCHAR(191) NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    `status` VARCHAR(32) NOT NULL DEFAULT 'offline',
    `lastSeenAt` DATETIME(3) NULL,
    `lastPunchAt` DATETIME(3) NULL,
    `attlogStamp` VARCHAR(64) NULL DEFAULT '0',
    `operlogStamp` VARCHAR(64) NULL DEFAULT '0',
    `ipAddress` VARCHAR(64) NULL,
    `firmwareVersion` VARCHAR(128) NULL,
    `pushVersion` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_biometric_devices_serialNumber_key`(`serialNumber`),
    INDEX `hrms_ce_biometric_devices_org_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_biometric_user_mappings` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `deviceId` CHAR(36) NULL,
    `deviceUserId` VARCHAR(64) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_biometric_user_map_org_user_idx`(`organizationId`, `deviceUserId`),
    INDEX `hrms_ce_biometric_user_map_org_member_idx`(`organizationId`, `membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_biometric_punches` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `deviceId` CHAR(36) NOT NULL,
    `deviceUserId` VARCHAR(64) NOT NULL,
    `punchedAt` DATETIME(3) NOT NULL,
    `deviceLocalTime` VARCHAR(32) NOT NULL,
    `inOutMode` INTEGER NOT NULL DEFAULT 0,
    `verifyMode` INTEGER NOT NULL DEFAULT 1,
    `workCode` VARCHAR(32) NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `failureReason` VARCHAR(255) NULL,
    `processedAt` DATETIME(3) NULL,
    `membershipId` VARCHAR(191) NULL,
    `rawLine` VARCHAR(255) NULL,
    `dedupeKey` VARCHAR(128) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `hrms_ce_biometric_punches_dedupeKey_key`(`dedupeKey`),
    INDEX `hrms_ce_biometric_punches_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_biometric_punches_org_mem_punch_idx`(`organizationId`, `membershipId`, `punchedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_biometric_settings` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `pairingMode` VARCHAR(32) NOT NULL DEFAULT 'device',
    `duplicateWindowMinutes` INTEGER NOT NULL DEFAULT 2,
    `offlineThresholdMinutes` INTEGER NOT NULL DEFAULT 5,
    `autoMatchOnEmployeeNumber` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_biometric_settings_organizationId_key`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_devices` ADD CONSTRAINT `hrms_ce_biometric_devices_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_user_mappings` ADD CONSTRAINT `hrms_ce_biometric_user_mappings_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_user_mappings` ADD CONSTRAINT `hrms_ce_biometric_user_mappings_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `hrms_ce_biometric_devices`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_user_mappings` ADD CONSTRAINT `hrms_ce_biometric_user_mappings_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_punches` ADD CONSTRAINT `hrms_ce_biometric_punches_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_punches` ADD CONSTRAINT `hrms_ce_biometric_punches_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `hrms_ce_biometric_devices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_punches` ADD CONSTRAINT `hrms_ce_biometric_punches_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_settings` ADD CONSTRAINT `hrms_ce_biometric_settings_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
