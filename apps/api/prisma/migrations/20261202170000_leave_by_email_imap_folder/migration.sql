ALTER TABLE `hrms_ce_leave_by_email_settings`
  ADD COLUMN `imap_folder` VARCHAR(191) NOT NULL DEFAULT 'INBOX';
