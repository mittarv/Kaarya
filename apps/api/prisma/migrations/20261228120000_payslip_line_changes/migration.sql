-- Lines Finance changed or left out on this payslip only.
ALTER TABLE `hrms_ce_payslips` ADD COLUMN `lineChanges` JSON NULL;
