-- Existing custom fields keep a NULL section, so they stay hidden until an admin places them.
ALTER TABLE `hrms_ce_employee_custom_field_definitions`
  ADD COLUMN `section` VARCHAR(32) NULL,
  ADD COLUMN `fieldType` VARCHAR(16) NOT NULL DEFAULT 'text',
  ADD COLUMN `options` JSON NULL,
  ADD COLUMN `employeeEditable` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `requiresApproval` BOOLEAN NOT NULL DEFAULT true;
