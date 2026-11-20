-- Custom formulas + payroll-only statutory deductions (PT/TDS) stay out of CTC templates.
ALTER TABLE `hrms_ce_salary_components`
  ADD COLUMN `defaultFormula` VARCHAR(500) NULL,
  ADD COLUMN `appliesIn` VARCHAR(16) NOT NULL DEFAULT 'structure';

ALTER TABLE `hrms_ce_salary_template_lines`
  ADD COLUMN `formula` VARCHAR(500) NULL;

ALTER TABLE `hrms_ce_employee_compensation_lines`
  ADD COLUMN `formula` VARCHAR(500) NULL;

CREATE INDEX `hrms_ce_salary_components_entity_applies_idx`
  ON `hrms_ce_salary_components`(`entityId`, `appliesIn`, `status`);
