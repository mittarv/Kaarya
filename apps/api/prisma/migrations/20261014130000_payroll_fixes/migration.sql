-- AlterTable
ALTER TABLE `hrms_ce_memberships` ADD COLUMN `rejoinedOn` DATE NULL;

-- AlterTable
ALTER TABLE `hrms_ce_payslip_adjustments` ADD COLUMN `arrearsFor` CHAR(7) NULL;
