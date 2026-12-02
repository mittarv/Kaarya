DROP INDEX `hrms_ce_leave_by_email_settings_inbound_address_key` ON `hrms_ce_leave_by_email_settings`;
DROP INDEX `hrms_ce_leave_by_email_settings_source_mode_alias_address_idx` ON `hrms_ce_leave_by_email_settings`;

ALTER TABLE `hrms_ce_leave_by_email_settings`
  DROP COLUMN `source_mode`,
  DROP COLUMN `inbound_token_hash`,
  DROP COLUMN `inbound_address`,
  ADD COLUMN `imap_folder` VARCHAR(191) NOT NULL DEFAULT 'INBOX';
