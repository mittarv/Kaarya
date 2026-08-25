ALTER TABLE `hrms_ce_designations`
    ADD COLUMN `nameKey` VARCHAR(191) NULL,
    ADD COLUMN `parentKey` VARCHAR(191) NULL,
    ADD COLUMN `jobPositionId` VARCHAR(191) NULL,
    ADD COLUMN `createdByUserId` VARCHAR(191) NULL,
    ADD COLUMN `updatedByUserId` VARCHAR(191) NULL;

UPDATE `hrms_ce_designations`
SET `nameKey` = LOWER(TRIM(`name`))
WHERE `nameKey` IS NULL;

UPDATE `hrms_ce_designations`
SET `nameKey` = `id`
WHERE `nameKey` IS NULL OR `nameKey` = '';

UPDATE `hrms_ce_designations`
SET `parentKey` = CASE
    WHEN `departmentId` IS NOT NULL THEN CONCAT('department:', `departmentId`)
    ELSE CONCAT('orphan:', `id`)
END
WHERE `parentKey` IS NULL;

UPDATE `hrms_ce_designations` AS `ranked`
JOIN (
    SELECT
        `id`,
        ROW_NUMBER() OVER (
            PARTITION BY `organizationId`, `parentKey`, `nameKey`
            ORDER BY `createdAt` ASC, `id` ASC
        ) AS `rowNumber`
    FROM `hrms_ce_designations`
) AS `dupes` ON `dupes`.`id` = `ranked`.`id`
SET `ranked`.`nameKey` = CONCAT(`ranked`.`nameKey`, '-', LEFT(`ranked`.`id`, 8))
WHERE `dupes`.`rowNumber` > 1;

ALTER TABLE `hrms_ce_designations`
    MODIFY `nameKey` VARCHAR(191) NOT NULL,
    MODIFY `parentKey` VARCHAR(191) NOT NULL;

ALTER TABLE `hrms_ce_designations`
    DROP FOREIGN KEY `hrms_ce_designations_departmentId_fkey`;

DROP INDEX `hrms_ce_designations_organizationId_name_key` ON `hrms_ce_designations`;

CREATE UNIQUE INDEX `hrms_ce_designations_organizationId_parentKey_nameKey_key`
    ON `hrms_ce_designations`(`organizationId`, `parentKey`, `nameKey`);
CREATE INDEX `hrms_ce_designations_jobPositionId_idx` ON `hrms_ce_designations`(`jobPositionId`);

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_departmentId_fkey`
    FOREIGN KEY (`departmentId`) REFERENCES `hrms_ce_departments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_jobPositionId_fkey`
    FOREIGN KEY (`jobPositionId`) REFERENCES `hrms_ce_job_positions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_createdByUserId_fkey`
    FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_updatedByUserId_fkey`
    FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
