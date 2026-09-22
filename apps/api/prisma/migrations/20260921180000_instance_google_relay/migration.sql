-- Stable tenant_id for the Google auth relay, plus org-admin OAuth mode.
CREATE TABLE `hrms_ce_instance` (
    `id` CHAR(36) NOT NULL,
    `singleton` INTEGER NOT NULL DEFAULT 1,
    `google_oauth_mode` VARCHAR(16) NOT NULL DEFAULT 'relay',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `hrms_ce_instance_singleton_key`(`singleton`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Match Org Admin Google logins on Google's stable subject, not only email.
ALTER TABLE `hrms_ce_users`
  ADD COLUMN `google_sub` VARCHAR(255) NULL,
  ADD UNIQUE INDEX `hrms_ce_users_google_sub_key`(`google_sub`);
