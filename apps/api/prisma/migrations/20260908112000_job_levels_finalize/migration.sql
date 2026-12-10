-- HRMS-36 Job Level / Employee Grade Configuration
-- Reuse hrms_ce_salary_grades as the job-level master, add required keys/status,
-- normalize existing rows, and remove the direct job-role-to-level dependency.

ALTER TABLE `hrms_ce_salary_grades`
    ADD COLUMN `nameKey` VARCHAR(191) NULL,
    ADD COLUMN `codeKey` VARCHAR(191) NULL,
    ADD COLUMN `status` VARCHAR(32) NOT NULL DEFAULT 'active';

UPDATE `hrms_ce_salary_grades`
SET `nameKey` = LOWER(TRIM(`name`))
WHERE `nameKey` IS NULL OR `nameKey` = '';

UPDATE `hrms_ce_salary_grades`
SET `nameKey` = `id`
WHERE `nameKey` IS NULL OR `nameKey` = '';

UPDATE `hrms_ce_salary_grades` AS `ranked`
JOIN (
    SELECT
        `id`,
        ROW_NUMBER() OVER (
            PARTITION BY `organizationId`, `nameKey`
            ORDER BY `createdAt` ASC, `id` ASC
        ) AS `rowNumber`
    FROM `hrms_ce_salary_grades`
) AS `dupes` ON `dupes`.`id` = `ranked`.`id`
SET `ranked`.`nameKey` = CONCAT(`ranked`.`nameKey`, '-', LEFT(`ranked`.`id`, 8))
WHERE `dupes`.`rowNumber` > 1;

UPDATE `hrms_ce_salary_grades`
SET `code` = CONCAT('LEVEL-', UPPER(LEFT(REPLACE(`id`, '-', ''), 6)))
WHERE `code` IS NULL OR TRIM(`code`) = '';

UPDATE `hrms_ce_salary_grades`
SET `codeKey` = LOWER(TRIM(`code`))
WHERE `codeKey` IS NULL OR `codeKey` = '';

UPDATE `hrms_ce_salary_grades` AS g
INNER JOIN (
    SELECT `id`,
           ROW_NUMBER() OVER (
               PARTITION BY `organizationId`, LOWER(TRIM(`code`))
               ORDER BY `createdAt`, `id`
           ) AS `rn`
    FROM `hrms_ce_salary_grades`
) AS ranked ON ranked.`id` = g.`id`
SET g.`code` = CONCAT(g.`code`, '-', ranked.`rn`),
    g.`codeKey` = CONCAT(g.`codeKey`, '-', ranked.`rn`)
WHERE ranked.`rn` > 1;

UPDATE `hrms_ce_salary_grades` AS g
INNER JOIN (
    SELECT `id`,
           ROW_NUMBER() OVER (
               PARTITION BY `organizationId`
               ORDER BY CASE WHEN `sortOrder` < 1 THEN 999999 ELSE `sortOrder` END, `name`, `id`
           ) AS `rn`
    FROM `hrms_ce_salary_grades`
) AS ranked ON ranked.`id` = g.`id`
SET g.`sortOrder` = ranked.`rn`;

ALTER TABLE `hrms_ce_salary_grades`
    MODIFY `nameKey` VARCHAR(191) NOT NULL,
    MODIFY `code` VARCHAR(191) NOT NULL,
    MODIFY `codeKey` VARCHAR(191) NOT NULL,
    MODIFY `sortOrder` INTEGER NOT NULL;

DROP INDEX `hrms_ce_salary_grades_organizationId_name_key` ON `hrms_ce_salary_grades`;
CREATE UNIQUE INDEX `hrms_ce_salary_grades_organizationId_nameKey_key`
    ON `hrms_ce_salary_grades`(`organizationId`, `nameKey`);
CREATE UNIQUE INDEX `hrms_ce_salary_grades_organizationId_codeKey_key`
    ON `hrms_ce_salary_grades`(`organizationId`, `codeKey`);
CREATE INDEX `hrms_ce_salary_grades_organizationId_status_sortOrder_idx`
    ON `hrms_ce_salary_grades`(`organizationId`, `status`, `sortOrder`);

ALTER TABLE `hrms_ce_designations`
    DROP FOREIGN KEY `hrms_ce_designations_salaryGradeId_fkey`;

ALTER TABLE `hrms_ce_designations`
    DROP COLUMN `salaryGradeId`;
