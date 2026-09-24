-- HRMS-50: Compliance & Statutory configuration framework.

CREATE TABLE `hrms_ce_legal_entities` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(220) NOT NULL,
    `country` CHAR(2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_legal_entities_org_name_key`(`organizationId`, `nameKey`),
    INDEX `hrms_ce_legal_entities_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_legal_entities_org_country_idx`(`organizationId`, `country`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_membership_legal_entity_assignments` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `membershipId` CHAR(36) NOT NULL,
    `legalEntityId` CHAR(36) NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `effectiveTo` DATE NULL,
    `createdByUserId` CHAR(36) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_mlea_org_mem_from_idx`(`organizationId`, `membershipId`, `effectiveFrom`),
    INDEX `hrms_ce_mlea_le_to_idx`(`legalEntityId`, `effectiveTo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_statutory_schemes` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `legalEntityId` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(220) NOT NULL,
    `schemeType` VARCHAR(40) NOT NULL,
    `calculationRule` JSON NULL,
    `eligibilityRule` JSON NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_stat_schemes_entity_name_key`(`legalEntityId`, `nameKey`),
    INDEX `hrms_ce_stat_schemes_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_stat_schemes_entity_idx`(`legalEntityId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_statutory_scheme_versions` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `schemeId` CHAR(36) NOT NULL,
    `versionLabel` VARCHAR(40) NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `effectiveTo` DATE NULL,
    `calculationConfig` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_stat_scheme_ver_label`(`schemeId`, `versionLabel`),
    INDEX `hrms_ce_stat_scheme_ver_from_idx`(`schemeId`, `effectiveFrom`),
    INDEX `hrms_ce_stat_scheme_ver_org_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_filing_requirements` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `schemeId` CHAR(36) NOT NULL,
    `frequency` VARCHAR(32) NOT NULL,
    `dueDay` VARCHAR(8) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_filing_req_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_filing_req_scheme_idx`(`schemeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_filing_records` (
    `id` CHAR(36) NOT NULL,
    `organizationId` CHAR(36) NOT NULL,
    `requirementId` CHAR(36) NOT NULL,
    `periodStart` DATE NOT NULL,
    `periodEnd` DATE NOT NULL,
    `dueDate` DATE NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `proofFileName` VARCHAR(191) NULL,
    `proofMimeType` VARCHAR(191) NULL,
    `proofFileSize` INT NULL,
    `proofStorageKey` VARCHAR(191) NULL,
    `filedByUserId` CHAR(36) NULL,
    `filedAt` DATETIME(3) NULL,
    `notes` VARCHAR(1000) NULL,
    `revisesRecordId` CHAR(36) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_filing_rec_req_period`(`requirementId`, `periodStart`, `periodEnd`),
    INDEX `hrms_ce_filing_rec_org_status_due`(`organizationId`, `status`, `dueDate`),
    INDEX `hrms_ce_filing_rec_req_idx`(`requirementId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_legal_entities`
  ADD CONSTRAINT `hrms_ce_legal_entities_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_membership_legal_entity_assignments`
  ADD CONSTRAINT `hrms_ce_mlea_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_mlea_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_mlea_legalEntityId_fkey`
  FOREIGN KEY (`legalEntityId`) REFERENCES `hrms_ce_legal_entities`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_mlea_createdByUserId_fkey`
  FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_statutory_schemes`
  ADD CONSTRAINT `hrms_ce_stat_schemes_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_stat_schemes_legalEntityId_fkey`
  FOREIGN KEY (`legalEntityId`) REFERENCES `hrms_ce_legal_entities`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_statutory_scheme_versions`
  ADD CONSTRAINT `hrms_ce_stat_scheme_ver_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_stat_scheme_ver_schemeId_fkey`
  FOREIGN KEY (`schemeId`) REFERENCES `hrms_ce_statutory_schemes`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_filing_requirements`
  ADD CONSTRAINT `hrms_ce_filing_req_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_filing_req_schemeId_fkey`
  FOREIGN KEY (`schemeId`) REFERENCES `hrms_ce_statutory_schemes`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_filing_records`
  ADD CONSTRAINT `hrms_ce_filing_rec_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_filing_rec_requirementId_fkey`
  FOREIGN KEY (`requirementId`) REFERENCES `hrms_ce_filing_requirements`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_filing_rec_filedByUserId_fkey`
  FOREIGN KEY (`filedByUserId`) REFERENCES `hrms_ce_users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_filing_rec_revisesRecordId_fkey`
  FOREIGN KEY (`revisesRecordId`) REFERENCES `hrms_ce_filing_records`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed org role permissions for statutory compliance (HRMS-50)
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'legal_entity.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'legal_entity.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'statutory_scheme.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'statutory_scheme.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'statutory_rate.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'statutory_rate.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'filing_requirement.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'filing_requirement.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'filing_status.track', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'filing_status.track'
  );
