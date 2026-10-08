-- AlterTable
ALTER TABLE `hrms_ce_comp_off_requests`
    ADD COLUMN `proofStorageKey` VARCHAR(64) NULL,
    ADD COLUMN `proofFileName` VARCHAR(255) NULL,
    ADD COLUMN `proofMimeType` VARCHAR(100) NULL,
    ADD COLUMN `proofFileSize` INTEGER NULL;
