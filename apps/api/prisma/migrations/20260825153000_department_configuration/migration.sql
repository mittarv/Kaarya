-- AlterTable
ALTER TABLE `hrms_ce_departments`
    ADD COLUMN `companyId` VARCHAR(191) NULL,
    ADD COLUMN `nameKey` VARCHAR(191) NULL,
    ADD COLUMN `headMembershipId` VARCHAR(191) NULL,
    ADD COLUMN `createdByUserId` VARCHAR(191) NULL,
    ADD COLUMN `updatedByUserId` VARCHAR(191) NULL;

UPDATE `hrms_ce_departments`
SET `nameKey` = LOWER(TRIM(`name`))
WHERE `nameKey` IS NULL;

UPDATE `hrms_ce_departments`
SET `nameKey` = `id`
WHERE `nameKey` IS NULL OR `nameKey` = '';

UPDATE `hrms_ce_departments` AS `ranked`
JOIN (
    SELECT
        `id`,
        ROW_NUMBER() OVER (
            PARTITION BY `organizationId`, `nameKey`
            ORDER BY `createdAt` ASC, `id` ASC
        ) AS `rowNumber`
    FROM `hrms_ce_departments`
) AS `dupes` ON `dupes`.`id` = `ranked`.`id`
SET `ranked`.`nameKey` = CONCAT(`ranked`.`nameKey`, '-', LEFT(`ranked`.`id`, 8))
WHERE `dupes`.`rowNumber` > 1;

UPDATE `hrms_ce_departments` AS `department`
SET `companyId` = (
    SELECT `company`.`id`
    FROM `hrms_ce_companies` AS `company`
    WHERE `company`.`organizationId` = `department`.`organizationId`
    ORDER BY `company`.`createdAt` ASC, `company`.`id` ASC
    LIMIT 1
)
WHERE `department`.`companyId` IS NULL;

UPDATE `hrms_ce_departments` AS `department`
SET `headMembershipId` = (
    SELECT `membership`.`id`
    FROM `hrms_ce_memberships` AS `membership`
    WHERE `membership`.`organizationId` = `department`.`organizationId`
    ORDER BY CASE WHEN `membership`.`roleSlug` = 'org_admin' THEN 0 ELSE 1 END, `membership`.`createdAt` ASC, `membership`.`id` ASC
    LIMIT 1
)
WHERE `department`.`headMembershipId` IS NULL;

ALTER TABLE `hrms_ce_departments`
    MODIFY `companyId` VARCHAR(191) NOT NULL,
    MODIFY `nameKey` VARCHAR(191) NOT NULL;

DROP INDEX `hrms_ce_departments_organizationId_name_key` ON `hrms_ce_departments`;

CREATE UNIQUE INDEX `hrms_ce_departments_organizationId_nameKey_key` ON `hrms_ce_departments`(`organizationId`, `nameKey`);
CREATE INDEX `hrms_ce_departments_companyId_idx` ON `hrms_ce_departments`(`companyId`);
CREATE INDEX `hrms_ce_departments_headMembershipId_idx` ON `hrms_ce_departments`(`headMembershipId`);

ALTER TABLE `hrms_ce_departments`
    ADD CONSTRAINT `hrms_ce_departments_companyId_fkey`
    FOREIGN KEY (`companyId`) REFERENCES `hrms_ce_companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_departments`
    ADD CONSTRAINT `hrms_ce_departments_headMembershipId_fkey`
    FOREIGN KEY (`headMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_departments`
    ADD CONSTRAINT `hrms_ce_departments_createdByUserId_fkey`
    FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_departments`
    ADD CONSTRAINT `hrms_ce_departments_updatedByUserId_fkey`
    FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
