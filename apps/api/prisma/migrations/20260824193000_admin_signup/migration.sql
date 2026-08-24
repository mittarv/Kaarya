-- AlterTable
ALTER TABLE `hrms_ce_users`
    MODIFY `email` VARCHAR(254) NOT NULL,
    ADD COLUMN `emailVerified` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `hrms_ce_organizations`
    ADD COLUMN `cin` VARCHAR(191) NULL,
    ADD COLUMN `createdByUserId` VARCHAR(191) NULL;

CREATE TEMPORARY TABLE `tmp_dup_org_names` AS
SELECT `id`
FROM `hrms_ce_organizations`
WHERE `name` IN (
    SELECT `name` FROM (
        SELECT `name` FROM `hrms_ce_organizations` GROUP BY `name` HAVING COUNT(*) > 1
    ) AS `dup_names`
);

UPDATE `hrms_ce_organizations` AS `org`
JOIN `tmp_dup_org_names` AS `dup` ON `dup`.`id` = `org`.`id`
SET `org`.`name` = CONCAT(LEFT(`org`.`name`, 170), ' (', SUBSTRING(`org`.`id`, 1, 8), ')');

DROP TEMPORARY TABLE `tmp_dup_org_names`;

CREATE UNIQUE INDEX `hrms_ce_organizations_name_key` ON `hrms_ce_organizations`(`name`);

ALTER TABLE `hrms_ce_organizations` ADD CONSTRAINT `hrms_ce_organizations_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
