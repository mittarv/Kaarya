-- CreateTable
CREATE TABLE `hrms_ce_employee_types` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NULL,
    `description` VARCHAR(191) NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_employee_types_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `hrms_ce_employee_types_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_types` ADD CONSTRAINT `hrms_ce_employee_types_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
