-- Job Role / Title Configuration (HRMS-9)
-- Job titles hang directly off departments: job positions are removed entirely,
-- departmentId becomes mandatory, and removal becomes a soft delete.

-- 1. Inherit the department from the job position for titles that only had a position.
UPDATE `hrms_ce_designations` AS d
INNER JOIN `hrms_ce_job_positions` AS p ON p.`id` = d.`jobPositionId`
SET d.`departmentId` = p.`departmentId`
WHERE d.`departmentId` IS NULL;

-- 2. Drop titles that never had a department and were never assigned to anyone.
--    Anything still department-less after this is referenced by an employee and
--    will fail step 6 loudly rather than lose the reference silently.
DELETE FROM `hrms_ce_designations`
WHERE `departmentId` IS NULL
  AND `id` NOT IN (
    SELECT `designationId` FROM (
      SELECT DISTINCT `designationId`
      FROM `hrms_ce_memberships`
      WHERE `designationId` IS NOT NULL
    ) AS assigned
  );

-- 3. Collapsing positions into departments can collide two titles that were
--    unique only because they sat under different positions. Suffix the newer
--    ones so no employee assignment is lost.
UPDATE `hrms_ce_designations` AS d
INNER JOIN (
    SELECT `id`,
        ROW_NUMBER() OVER (
            PARTITION BY `organizationId`, `departmentId`, `nameKey`
            ORDER BY `createdAt`, `id`
        ) AS `rn`
    FROM `hrms_ce_designations`
    WHERE `departmentId` IS NOT NULL
) AS dup ON dup.`id` = d.`id`
SET d.`name` = CONCAT(d.`name`, ' (', dup.`rn`, ')'),
    d.`nameKey` = CONCAT(d.`nameKey`, ' (', dup.`rn`, ')')
WHERE dup.`rn` > 1;

-- 4. Every live title now scopes its uniqueness to its department.
UPDATE `hrms_ce_designations`
SET `parentKey` = CONCAT('department:', `departmentId`)
WHERE `departmentId` IS NOT NULL;

-- 5. Soft delete columns.
ALTER TABLE `hrms_ce_designations`
    ADD COLUMN `isActive` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `deletedByUserId` VARCHAR(191) NULL,
    ADD COLUMN `deletedAt` DATETIME(3) NULL;

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_deletedByUserId_fkey`
    FOREIGN KEY (`deletedByUserId`) REFERENCES `hrms_ce_users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX `hrms_ce_designations_organizationId_deletedAt_idx`
    ON `hrms_ce_designations`(`organizationId`, `deletedAt`);

-- 6. A job title cannot exist without a department.
ALTER TABLE `hrms_ce_designations`
    MODIFY `departmentId` VARCHAR(191) NOT NULL;

-- 7. Remove the job position reference from job titles.
ALTER TABLE `hrms_ce_designations`
    DROP FOREIGN KEY `hrms_ce_designations_jobPositionId_fkey`;

DROP INDEX `hrms_ce_designations_jobPositionId_idx` ON `hrms_ce_designations`;

ALTER TABLE `hrms_ce_designations`
    DROP COLUMN `jobPositionId`;

-- 8. Remove the job position reference from employees.
ALTER TABLE `hrms_ce_memberships`
    DROP FOREIGN KEY `hrms_ce_memberships_jobPositionId_fkey`;

DROP INDEX `hrms_ce_memberships_jobPositionId_idx` ON `hrms_ce_memberships`;

ALTER TABLE `hrms_ce_memberships`
    DROP COLUMN `jobPositionId`;

-- 9. Job positions are gone.
DROP TABLE `hrms_ce_job_positions`;
