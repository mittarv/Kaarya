CREATE TABLE `hrms_ce_instance_departments` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdByUserId` VARCHAR(191) NULL,
    `updatedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_instance_departments_nameKey_key`(`nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_departments`
    ADD COLUMN `instanceDepartmentId` VARCHAR(191) NULL;

CREATE INDEX `hrms_ce_departments_instanceDepartmentId_idx`
    ON `hrms_ce_departments`(`instanceDepartmentId`);

ALTER TABLE `hrms_ce_departments`
    ADD CONSTRAINT `hrms_ce_departments_instanceDepartmentId_fkey`
    FOREIGN KEY (`instanceDepartmentId`) REFERENCES `hrms_ce_instance_departments`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_instance_departments`
    ADD CONSTRAINT `hrms_ce_instance_departments_createdByUserId_fkey`
    FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_instance_departments`
    ADD CONSTRAINT `hrms_ce_instance_departments_updatedByUserId_fkey`
    FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO `hrms_ce_instance_departments` (`id`, `name`, `nameKey`, `status`, `createdAt`, `updatedAt`)
SELECT
    UUID(),
    MIN(`name`) AS `name`,
    `nameKey`,
    'active',
    NOW(3),
    NOW(3)
FROM `hrms_ce_departments`
GROUP BY `nameKey`;

UPDATE `hrms_ce_departments` AS `d`
INNER JOIN `hrms_ce_instance_departments` AS `i` ON `d`.`nameKey` = `i`.`nameKey`
SET `d`.`instanceDepartmentId` = `i`.`id`;
