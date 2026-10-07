-- AlterTable
ALTER TABLE `hrms_ce_salary_components` ADD COLUMN `payFrequency` VARCHAR(16) NOT NULL DEFAULT 'monthly';

-- AlterTable
ALTER TABLE `hrms_ce_employee_compensation_lines` ADD COLUMN `payFrequency` VARCHAR(16) NOT NULL DEFAULT 'monthly';
