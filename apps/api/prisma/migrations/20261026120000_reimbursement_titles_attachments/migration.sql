ALTER TABLE `hrms_ce_reimbursement_claims`
  ADD COLUMN `title` VARCHAR(160) NOT NULL DEFAULT '';
UPDATE `hrms_ce_reimbursement_claims` SET `title` = LEFT(`description`, 160) WHERE `title` = '';

CREATE TABLE `hrms_ce_reimbursement_claim_attachments` (
  `id` VARCHAR(191) NOT NULL,
  `claimId` VARCHAR(191) NOT NULL,
  `storageKey` VARCHAR(191) NOT NULL,
  `fileName` VARCHAR(255) NOT NULL,
  `mimeType` VARCHAR(120) NOT NULL,
  `fileSize` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `hrms_ce_reimb_attachment_claim_idx`(`claimId`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_reimbursement_claim_attachments`
  ADD CONSTRAINT `hrms_ce_reimb_attachment_claim_fkey`
  FOREIGN KEY (`claimId`) REFERENCES `hrms_ce_reimbursement_claims`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
