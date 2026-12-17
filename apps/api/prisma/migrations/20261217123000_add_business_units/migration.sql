-- AlterTable
ALTER TABLE `hrms_ce_memberships` ADD COLUMN `businessUnitCustom` VARCHAR(191) NULL,
    ADD COLUMN `businessUnitId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `hrms_ce_instance_business_units` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `createdByUserId` VARCHAR(191) NULL,
    `updatedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_business_units_nameKey_key`(`nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_business_units` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `instanceBusinessUnitId` VARCHAR(191) NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `createdByUserId` VARCHAR(191) NULL,
    `updatedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_business_units_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_business_units_organizationId_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_business_units_instanceBusinessUnitId_idx`(`instanceBusinessUnitId`),
    UNIQUE INDEX `hrms_ce_business_units_organizationId_nameKey_key`(`organizationId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `hrms_ce_memberships_organizationId_businessUnitId_idx` ON `hrms_ce_memberships`(`organizationId`, `businessUnitId`);

-- AddForeignKey
ALTER TABLE `hrms_ce_memberships` ADD CONSTRAINT `hrms_ce_memberships_businessUnitId_fkey` FOREIGN KEY (`businessUnitId`) REFERENCES `hrms_ce_business_units`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_instance_business_units` ADD CONSTRAINT `hrms_ce_instance_business_units_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_instance_business_units` ADD CONSTRAINT `hrms_ce_instance_business_units_updatedByUserId_fkey` FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_business_units` ADD CONSTRAINT `hrms_ce_business_units_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_business_units` ADD CONSTRAINT `hrms_ce_business_units_instanceBusinessUnitId_fkey` FOREIGN KEY (`instanceBusinessUnitId`) REFERENCES `hrms_ce_instance_business_units`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_business_units` ADD CONSTRAINT `hrms_ce_business_units_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_business_units` ADD CONSTRAINT `hrms_ce_business_units_updatedByUserId_fkey` FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

