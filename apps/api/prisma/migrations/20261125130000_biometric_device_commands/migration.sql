-- CreateTable
CREATE TABLE `hrms_ce_biometric_device_commands` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `deviceId` CHAR(36) NOT NULL,
    `cmdSeq` INTEGER NOT NULL AUTO_INCREMENT,
    `command` VARCHAR(512) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `returnCode` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sentAt` DATETIME(3) NULL,
    `ackedAt` DATETIME(3) NULL,

    UNIQUE INDEX `hrms_ce_biometric_device_commands_cmdSeq_key`(`cmdSeq`),
    INDEX `hrms_ce_biometric_device_cmds_device_status_idx`(`deviceId`, `status`),
    INDEX `hrms_ce_biometric_device_cmds_org_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_device_commands` ADD CONSTRAINT `hrms_ce_biometric_device_commands_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_biometric_device_commands` ADD CONSTRAINT `hrms_ce_biometric_device_commands_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `hrms_ce_biometric_devices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
