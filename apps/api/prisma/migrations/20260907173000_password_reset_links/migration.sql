CREATE TABLE `hrms_ce_password_resets` (
  `id` CHAR(36) NOT NULL,
  `userId` CHAR(36) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `hrms_ce_password_resets_tokenHash_key`(`tokenHash`),
  INDEX `hrms_ce_password_resets_userId_createdAt_idx`(`userId`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_password_resets`
  ADD CONSTRAINT `hrms_ce_password_resets_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `hrms_ce_users`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
