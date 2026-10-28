ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `workType` VARCHAR(16) NULL,
  ADD COLUMN `primaryWorkLocation` VARCHAR(191) NULL,
  ADD COLUMN `secondaryWorkLocation` VARCHAR(191) NULL;

UPDATE `hrms_ce_memberships`
SET `primaryWorkLocation` = `workLocation`
WHERE `workLocation` IS NOT NULL
  AND `workLocation` <> ''
  AND `primaryWorkLocation` IS NULL;

ALTER TABLE `hrms_ce_exit_cases`
  ADD COLUMN `noticeStartsOn` DATE NULL;

CREATE TABLE `hrms_ce_employee_identity_documents` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `documentType` VARCHAR(191) NOT NULL,
  `documentNumber` VARCHAR(64) NULL,
  `issuingCountry` VARCHAR(191) NULL,
  `expiresOn` DATE NULL,
  `verificationStatus` VARCHAR(191) NOT NULL DEFAULT 'unverified',
  `documentId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `hrms_ce_employee_identity_documents_documentId_key`(`documentId`),
  INDEX `hrms_ce_identity_docs_org_member_idx`(`organizationId`, `membershipId`),
  CONSTRAINT `hrms_ce_employee_identity_documents_org_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `hrms_ce_employee_identity_documents_member_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `hrms_ce_employee_identity_documents_document_fkey` FOREIGN KEY (`documentId`) REFERENCES `hrms_ce_employee_documents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO `hrms_ce_employee_identity_documents` (
  `id`,
  `organizationId`,
  `membershipId`,
  `documentType`,
  `documentNumber`,
  `issuingCountry`,
  `expiresOn`,
  `verificationStatus`,
  `createdAt`,
  `updatedAt`
)
SELECT
  UUID(),
  m.`organizationId`,
  p.`membershipId`,
  COALESCE(NULLIF(p.`identityDocumentType`, ''), 'other'),
  p.`governmentId`,
  p.`identityIssuingCountry`,
  p.`identityExpiresOn`,
  COALESCE(NULLIF(p.`identityVerificationStatus`, ''), 'unverified'),
  NOW(3),
  NOW(3)
FROM `hrms_ce_employee_profiles` p
JOIN `hrms_ce_memberships` m ON m.`id` = p.`membershipId`
WHERE (p.`identityDocumentType` IS NOT NULL AND p.`identityDocumentType` <> '')
   OR (p.`governmentId` IS NOT NULL AND p.`governmentId` <> '');
