CREATE TABLE `hrms_ce_leave_by_email_settings` (
  `entity_id` VARCHAR(191) NOT NULL,
  `alias_address` VARCHAR(191) NOT NULL,
  `imap_host` VARCHAR(253) NOT NULL,
  `imap_port` INTEGER NOT NULL DEFAULT 993,
  `imap_username` VARCHAR(191) NOT NULL,
  `imap_password_cipher` TEXT NOT NULL,
  `default_leave_type_id` VARCHAR(191) NOT NULL,
  `imap_uid_validity` INTEGER UNSIGNED NULL,
  `imap_last_uid` INTEGER UNSIGNED NOT NULL DEFAULT 0,
  `sync_claim_token` CHAR(36) NULL,
  `sync_locked_until` DATETIME(3) NULL,
  `last_sync_at` DATETIME(3) NULL,
  `last_sync_status` VARCHAR(16) NOT NULL DEFAULT 'never',
  `last_sync_error` VARCHAR(500) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`entity_id`),
  CONSTRAINT `hrms_ce_leave_email_settings_entity_fk`
    FOREIGN KEY (`entity_id`) REFERENCES `hrms_ce_organizations` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_leave_by_email_messages` (
  `id` CHAR(36) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `message_id_hash` CHAR(64) NOT NULL,
  `message_id` TEXT NULL,
  `sender_email` VARCHAR(191) NOT NULL,
  `start_date` DATE NOT NULL,
  `end_date` DATE NOT NULL,
  `result` VARCHAR(16) NOT NULL,
  `detail` VARCHAR(500) NULL,
  `leave_request_ids` JSON NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `hrms_ce_leave_email_message_key` (`organization_id`, `message_id_hash`),
  INDEX `hrms_ce_leave_email_activity_idx` (`organization_id`, `created_at`),
  CONSTRAINT `hrms_ce_leave_email_messages_org_fk`
    FOREIGN KEY (`organization_id`) REFERENCES `hrms_ce_organizations` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
