-- Optional components, payroll items without proration, % reference and soft delete.
ALTER TABLE `hrms_ce_salary_components`
  ADD COLUMN `appliesToAll` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `prorate` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `referenceComponentId` VARCHAR(191) NULL,
  ADD COLUMN `deletedAt` DATETIME(3) NULL,
  ADD COLUMN `deletedByUserId` VARCHAR(191) NULL;

CREATE INDEX `hrms_ce_salary_components_entityId_deletedAt_idx` ON `hrms_ce_salary_components`(`entityId`, `deletedAt`);
CREATE INDEX `hrms_ce_salary_components_referenceComponentId_idx` ON `hrms_ce_salary_components`(`referenceComponentId`);

ALTER TABLE `hrms_ce_salary_components`
  ADD CONSTRAINT `hrms_ce_salary_components_referenceComponentId_fkey` FOREIGN KEY (`referenceComponentId`) REFERENCES `hrms_ce_salary_components`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Salary versions keep the component code they were assigned with.
ALTER TABLE `hrms_ce_employee_compensation_lines`
  ADD COLUMN `componentCode` VARCHAR(64) NULL;

-- Extra days worked and per-month optional switch-off on payslips.
ALTER TABLE `hrms_ce_payslips`
  ADD COLUMN `extraDays` DECIMAL(6, 2) NOT NULL DEFAULT 0,
  ADD COLUMN `excludedComponentIds` JSON NULL;
