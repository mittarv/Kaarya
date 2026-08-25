-- CreateTable
CREATE TABLE `hrms_ce_companies` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `logoUrl` VARCHAR(512) NULL,
    `parentCompanyId` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
    `createdByUserId` VARCHAR(191) NULL,
    `updatedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_companies_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_companies_parentCompanyId_idx`(`parentCompanyId`),
    UNIQUE INDEX `hrms_ce_companies_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_company_addresses` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `addressType` ENUM('REGISTERED_OFFICE', 'HEADQUARTERS', 'CORPORATE') NOT NULL,
    `addressLine` VARCHAR(500) NOT NULL,
    `country` VARCHAR(2) NOT NULL,
    `state` VARCHAR(191) NULL,
    `city` VARCHAR(191) NULL,
    `postalCode` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_company_addresses_companyId_idx`(`companyId`),
    UNIQUE INDEX `hrms_ce_company_addresses_companyId_addressType_key`(`companyId`, `addressType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_audit_logs` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `organizationId` VARCHAR(191) NOT NULL,
    `actorUserId` VARCHAR(191) NULL,
    `actorName` VARCHAR(191) NOT NULL,
    `action` VARCHAR(191) NOT NULL,
    `resourceType` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `changedFields` JSON NOT NULL,
    `previousValues` JSON NOT NULL,
    `updatedValues` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_audit_logs_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    INDEX `hrms_ce_audit_logs_resourceType_resourceId_idx`(`resourceType`, `resourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_companies` ADD CONSTRAINT `hrms_ce_companies_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_companies` ADD CONSTRAINT `hrms_ce_companies_parentCompanyId_fkey` FOREIGN KEY (`parentCompanyId`) REFERENCES `hrms_ce_companies`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_companies` ADD CONSTRAINT `hrms_ce_companies_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_companies` ADD CONSTRAINT `hrms_ce_companies_updatedByUserId_fkey` FOREIGN KEY (`updatedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_company_addresses` ADD CONSTRAINT `hrms_ce_company_addresses_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `hrms_ce_companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_audit_logs` ADD CONSTRAINT `hrms_ce_audit_logs_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO `hrms_ce_companies` (
    `id`,
    `organizationId`,
    `name`,
    `logoUrl`,
    `status`,
    `createdByUserId`,
    `updatedByUserId`,
    `createdAt`,
    `updatedAt`
)
SELECT
    UUID(),
    `org`.`id`,
    COALESCE(NULLIF(`org`.`legalName`, ''), `org`.`name`),
    `org`.`logoUrl`,
    'ACTIVE',
    `org`.`createdByUserId`,
    `org`.`createdByUserId`,
    `org`.`createdAt`,
    `org`.`updatedAt`
FROM `hrms_ce_organizations` AS `org`;

INSERT INTO `hrms_ce_company_addresses` (
    `id`,
    `companyId`,
    `addressType`,
    `addressLine`,
    `country`,
    `state`,
    `city`,
    `postalCode`,
    `createdAt`,
    `updatedAt`
)
SELECT
    UUID(),
    `company`.`id`,
    'REGISTERED_OFFICE',
    COALESCE(NULLIF(TRIM(CONCAT_WS('\n', `org`.`addressLine1`, `org`.`addressLine2`)), ''), `org`.`city`, 'Address not recorded'),
    CASE
        WHEN CHAR_LENGTH(TRIM(`org`.`country`)) = 2 THEN UPPER(TRIM(`org`.`country`))
        WHEN LOWER(TRIM(`org`.`country`)) IN ('india') THEN 'IN'
        WHEN LOWER(TRIM(`org`.`country`)) IN ('united states', 'usa', 'us') THEN 'US'
        WHEN LOWER(TRIM(`org`.`country`)) IN ('united kingdom', 'uk', 'great britain') THEN 'GB'
        WHEN LOWER(TRIM(`org`.`country`)) IN ('united arab emirates', 'uae') THEN 'AE'
        WHEN LOWER(TRIM(`org`.`country`)) IN ('singapore') THEN 'SG'
        ELSE 'IN'
    END,
    NULL,
    `org`.`city`,
    `org`.`postalCode`,
    `org`.`updatedAt`,
    `org`.`updatedAt`
FROM `hrms_ce_companies` AS `company`
JOIN `hrms_ce_organizations` AS `org` ON `org`.`id` = `company`.`organizationId`
WHERE
    (`org`.`addressLine1` IS NOT NULL AND TRIM(`org`.`addressLine1`) <> '')
    OR (`org`.`city` IS NOT NULL AND TRIM(`org`.`city`) <> '')
    OR (`org`.`postalCode` IS NOT NULL AND TRIM(`org`.`postalCode`) <> '')
    OR (`org`.`country` IS NOT NULL AND TRIM(`org`.`country`) <> '');
