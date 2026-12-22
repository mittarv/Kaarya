-- CreateTable
CREATE TABLE `hrms_ce_billables_grants` (
    `organizationId` VARCHAR(191) NOT NULL,
    `stateHash` CHAR(64) NOT NULL,
    `sessionHash` CHAR(64) NOT NULL,
    `verifierCipher` TEXT NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_billables_grants_stateHash_key`(`stateHash`),
    PRIMARY KEY (`organizationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_billables_connections` (
    `organizationId` VARCHAR(191) NOT NULL,
    `providerOrgId` CHAR(36) NOT NULL,
    `clientId` CHAR(36) NOT NULL,
    `apiKeyCipher` TEXT NOT NULL,
    `cursor` VARCHAR(19) NOT NULL DEFAULT '0',
    `nextPoll` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSync` DATETIME(3) NULL,
    `failures` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `hrms_ce_billables_connections_providerOrgId_key`(`providerOrgId`),
    UNIQUE INDEX `hrms_ce_billables_connections_clientId_key`(`clientId`),
    PRIMARY KEY (`organizationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_billables_claims` (
    `organizationId` VARCHAR(191) NOT NULL,
    `externalId` CHAR(36) NOT NULL,
    `employeeEmail` VARCHAR(320) COLLATE utf8mb4_bin NULL,
    `expenseDate` CHAR(10) NOT NULL,
    `details` JSON NOT NULL,

    INDEX `hrms_ce_billables_claims_organizationId_employeeEmail_expens_idx`(`organizationId`, `employeeEmail`, `expenseDate`),
    PRIMARY KEY (`organizationId`, `externalId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_billables_grants` ADD CONSTRAINT `hrms_ce_billables_grants_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_billables_connections` ADD CONSTRAINT `hrms_ce_billables_connections_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_billables_claims` ADD CONSTRAINT `hrms_ce_billables_claims_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_billables_connections`(`organizationId`) ON DELETE CASCADE ON UPDATE CASCADE;
