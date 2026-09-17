-- Entity accounts sign in with a one-time email code instead of a password.

DROP TABLE IF EXISTS `hrms_ce_password_resets`;

ALTER TABLE `hrms_ce_organizations` DROP COLUMN `passwordLoginEnabled`;

UPDATE `hrms_ce_users`
SET `passwordHash` = NULL
WHERE `isPlatformSuperadmin` = false;

CREATE TABLE `hrms_ce_login_otps` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `codeHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `consumedAt` DATETIME(3) NULL,
    `attemptCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_login_otps_email_createdAt_idx`(`email`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
