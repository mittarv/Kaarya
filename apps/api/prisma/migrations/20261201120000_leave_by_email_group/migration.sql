ALTER TABLE `hrms_ce_leave_by_email_settings`
  ADD COLUMN `source_mode` VARCHAR(16) NOT NULL DEFAULT 'mailbox',
  ADD COLUMN `inbound_token_hash` CHAR(64) NULL;
