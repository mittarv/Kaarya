ALTER TABLE `hrms_ce_salary_components` ADD COLUMN `variablePay` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `hrms_ce_employee_compensations` ADD COLUMN `optionalPayrollIds` JSON NULL;

-- Earnings already named as variable pay stop losing money to loss of pay.
UPDATE `hrms_ce_salary_components` SET `variablePay` = true
WHERE `componentType` = 'earning' AND LOWER(`name`) LIKE '%variable%';
