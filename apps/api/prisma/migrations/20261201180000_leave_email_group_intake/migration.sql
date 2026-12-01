ALTER TABLE `hrms_ce_leave_by_email_settings`
  ADD COLUMN `inbound_address` VARCHAR(191) NULL;

ALTER TABLE `hrms_ce_leave_by_email_settings`
  ALTER COLUMN `source_mode` SET DEFAULT 'group';

CREATE UNIQUE INDEX `hrms_ce_leave_by_email_settings_inbound_address_key`
  ON `hrms_ce_leave_by_email_settings`(`inbound_address`);
