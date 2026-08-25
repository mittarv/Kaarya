-- AlterTable
ALTER TABLE `hrms_ce_users` MODIFY `passwordHash` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `hrms_ce_organizations`
    ADD COLUMN `passwordLoginEnabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `googleLoginEnabled` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `googleClientId` VARCHAR(191) NULL,
    ADD COLUMN `googleClientSecret` TEXT NULL;
