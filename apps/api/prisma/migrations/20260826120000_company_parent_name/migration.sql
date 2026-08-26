-- Parent company is a label, not a graph. Existing rows keep the parent's name as text.

ALTER TABLE `hrms_ce_companies`
    ADD COLUMN `parentCompanyName` VARCHAR(191) NULL;

UPDATE `hrms_ce_companies` AS `child`
JOIN `hrms_ce_companies` AS `parent` ON `parent`.`id` = `child`.`parentCompanyId`
SET `child`.`parentCompanyName` = `parent`.`name`;

ALTER TABLE `hrms_ce_companies`
    DROP FOREIGN KEY `hrms_ce_companies_parentCompanyId_fkey`;

ALTER TABLE `hrms_ce_companies`
    DROP INDEX `hrms_ce_companies_parentCompanyId_idx`;

ALTER TABLE `hrms_ce_companies`
    DROP COLUMN `parentCompanyId`;
