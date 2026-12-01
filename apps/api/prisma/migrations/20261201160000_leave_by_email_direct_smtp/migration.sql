-- Existing mailbox and group settings remain readable for admins to replace.
-- Only direct SMTP addresses are accepted by the new receiver.
ALTER TABLE `hrms_ce_leave_by_email_settings`
  ALTER COLUMN `source_mode` SET DEFAULT 'smtp';

CREATE INDEX `hrms_ce_leave_by_email_settings_source_mode_alias_address_idx`
  ON `hrms_ce_leave_by_email_settings`(`source_mode`, `alias_address`);
