ALTER TABLE `hrms_ce_reimbursement_settings`
  ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'in_house',
  ADD COLUMN `externalProvider` VARCHAR(120) NULL,
  ADD COLUMN `externalApiUrl` VARCHAR(2048) NULL,
  ADD COLUMN `externalApiTokenCipher` TEXT NULL,
  ADD COLUMN `externalLastSync` DATETIME(3) NULL;

CREATE TABLE `hrms_ce_reimbursement_external_imports` (
  `id` VARCHAR(36) NOT NULL,
  `entityId` VARCHAR(36) NOT NULL,
  `externalId` VARCHAR(191) NOT NULL,
  `claimId` VARCHAR(36) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_reimbursement_external_imports_claimId_key` (`claimId`),
  UNIQUE INDEX `hrms_ce_reimb_external_entity_external_id` (`entityId`, `externalId`),
  INDEX `hrms_ce_reimb_external_entity_idx` (`entityId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `hrms_ce_reimb_external_import_entity_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `hrms_ce_reimb_external_import_claim_fkey` FOREIGN KEY (`claimId`) REFERENCES `hrms_ce_reimbursement_claims` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
