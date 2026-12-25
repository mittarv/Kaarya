ALTER TABLE `hrms_ce_billables_grants` ADD COLUMN `legacyEntityId` VARCHAR(191) NULL;
ALTER TABLE `hrms_ce_billables_connections` ADD COLUMN `legacyEntityId` VARCHAR(191) NULL,
  ADD COLUMN `providerOrgName` VARCHAR(191) NULL;
UPDATE `hrms_ce_billables_grants` SET `legacyEntityId` = `organizationId`;
UPDATE `hrms_ce_billables_connections` SET `legacyEntityId` = `organizationId`;
ALTER TABLE `hrms_ce_billables_grants`
  DROP FOREIGN KEY `hrms_ce_billables_grants_organizationId_fkey`,
  ADD CONSTRAINT `hrms_ce_billables_grants_legacyEntityId_fkey`
  FOREIGN KEY (`legacyEntityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_billables_connections`
  DROP FOREIGN KEY `hrms_ce_billables_connections_organizationId_fkey`,
  ADD CONSTRAINT `hrms_ce_billables_connections_legacyEntityId_fkey`
  FOREIGN KEY (`legacyEntityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
