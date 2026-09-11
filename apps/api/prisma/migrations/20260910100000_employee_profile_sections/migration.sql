-- Profile Quick View: job confirmation, personal/identity/bank/statutory fields, document status.

ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `confirmedOn` DATE NULL;

ALTER TABLE `hrms_ce_employee_profiles`
  ADD COLUMN `preferredName` VARCHAR(191) NULL,
  ADD COLUMN `alternatePhone` VARCHAR(191) NULL,
  ADD COLUMN `identityDocumentType` VARCHAR(64) NULL,
  ADD COLUMN `identityIssuingCountry` VARCHAR(191) NULL,
  ADD COLUMN `identityExpiresOn` DATE NULL,
  ADD COLUMN `identityVerificationStatus` VARCHAR(32) NULL,
  ADD COLUMN `bankAccountHolderName` VARCHAR(191) NULL,
  ADD COLUMN `bankName` VARCHAR(191) NULL,
  ADD COLUMN `bankCode` VARCHAR(64) NULL,
  ADD COLUMN `bankBranch` VARCHAR(191) NULL,
  ADD COLUMN `bankAccountType` VARCHAR(32) NULL,
  ADD COLUMN `bankVerificationStatus` VARCHAR(32) NULL,
  ADD COLUMN `uan` VARCHAR(64) NULL,
  ADD COLUMN `pfNumber` VARCHAR(64) NULL,
  ADD COLUMN `esicNumber` VARCHAR(64) NULL;

ALTER TABLE `hrms_ce_employee_documents`
  ADD COLUMN `expiresOn` DATE NULL,
  ADD COLUMN `verificationStatus` VARCHAR(32) NOT NULL DEFAULT 'unverified';
