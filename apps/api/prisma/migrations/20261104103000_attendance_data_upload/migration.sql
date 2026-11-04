-- CreateTable
CREATE TABLE `hrms_ce_attendance_import_batches` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `uploadedByUserId` VARCHAR(191) NOT NULL,
    `format` VARCHAR(32) NOT NULL,
    `conflictMode` VARCHAR(16) NOT NULL DEFAULT 'skip',
    `fileName` VARCHAR(191) NOT NULL,
    `fileSize` INTEGER NULL,
    `storageKey` VARCHAR(191) NULL,
    `dateFrom` DATE NULL,
    `dateTo` DATE NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'uploaded',
    `totalRows` INTEGER NOT NULL DEFAULT 0,
    `importedRows` INTEGER NOT NULL DEFAULT 0,
    `skippedRows` INTEGER NOT NULL DEFAULT 0,
    `errorRows` INTEGER NOT NULL DEFAULT 0,
    `reason` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `hrms_ce_att_import_batches_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_att_import_batches_org_created_idx`(`organizationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_attendance_import_rows` (
    `id` CHAR(36) NOT NULL,
    `batchId` CHAR(36) NOT NULL,
    `rowNumber` INTEGER NOT NULL,
    `employeeNumber` VARCHAR(64) NULL,
    `membershipId` VARCHAR(191) NULL,
    `workDate` DATE NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `messages` JSON NOT NULL,
    `rawData` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_att_import_rows_batch_row_idx`(`batchId`, `rowNumber`),
    INDEX `hrms_ce_att_import_rows_batch_status_idx`(`batchId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_attendance_punches` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `punchedAt` DATETIME(3) NOT NULL,
    `direction` VARCHAR(16) NOT NULL DEFAULT 'unknown',
    `source` VARCHAR(32) NOT NULL DEFAULT 'import',
    `sourceReference` VARCHAR(255) NULL,
    `dedupeKey` VARCHAR(128) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `hrms_ce_attendance_punches_dedupeKey_key`(`dedupeKey`),
    INDEX `hrms_ce_att_punches_org_mem_punch_idx`(`organizationId`, `membershipId`, `punchedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_import_batches` ADD CONSTRAINT `hrms_ce_attendance_import_batches_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_import_batches` ADD CONSTRAINT `hrms_ce_attendance_import_batches_uploadedByUserId_fkey` FOREIGN KEY (`uploadedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_import_rows` ADD CONSTRAINT `hrms_ce_attendance_import_rows_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `hrms_ce_attendance_import_batches`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_import_rows` ADD CONSTRAINT `hrms_ce_attendance_import_rows_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_punches` ADD CONSTRAINT `hrms_ce_attendance_punches_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_attendance_punches` ADD CONSTRAINT `hrms_ce_attendance_punches_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
