-- HRMS-59: Departments are organization-wide master data with no Company/Entity link.
ALTER TABLE `hrms_ce_departments` DROP FOREIGN KEY `hrms_ce_departments_companyId_fkey`;
DROP INDEX `hrms_ce_departments_companyId_idx` ON `hrms_ce_departments`;
ALTER TABLE `hrms_ce_departments` DROP COLUMN `companyId`;
