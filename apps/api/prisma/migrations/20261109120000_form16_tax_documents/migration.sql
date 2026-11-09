-- CreateTable
CREATE TABLE `hrms_ce_tax_documents` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `documentType` VARCHAR(32) NOT NULL,
    `financialYear` VARCHAR(7) NOT NULL,
    `version` INTEGER NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `slotKey` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(255) NOT NULL,
    `storageKey` VARCHAR(191) NOT NULL,
    `fileSize` INTEGER NOT NULL,
    `uploadBatchId` CHAR(36) NULL,
    `uploadedByUserId` VARCHAR(191) NULL,
    `reissueReason` VARCHAR(500) NULL,
    `publishedByUserId` VARCHAR(191) NULL,
    `publishedAt` DATETIME(3) NULL,
    `supersededById` CHAR(36) NULL,
    `supersededAt` DATETIME(3) NULL,
    `withdrawnReason` VARCHAR(500) NULL,
    `withdrawnByUserId` VARCHAR(191) NULL,
    `withdrawnAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_tax_documents_org_fy_status_idx`(`organizationId`, `financialYear`, `status`),
    INDEX `hrms_ce_tax_documents_org_member_fy_idx`(`organizationId`, `membershipId`, `financialYear`),
    INDEX `hrms_ce_tax_documents_member_idx`(`membershipId`),
    INDEX `hrms_ce_tax_documents_batch_idx`(`uploadBatchId`),
    UNIQUE INDEX `hrms_ce_tax_documents_slot_key`(`slotKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_tax_document_upload_batches` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `financialYear` VARCHAR(7) NOT NULL,
    `documentType` VARCHAR(32) NOT NULL,
    `uploadedByUserId` VARCHAR(191) NOT NULL,
    `totalFiles` INTEGER NOT NULL DEFAULT 0,
    `matchedFiles` INTEGER NOT NULL DEFAULT 0,
    `unmatchedFiles` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'uploaded',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_tax_doc_batches_org_created_idx`(`organizationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_tax_document_upload_files` (
    `id` CHAR(36) NOT NULL,
    `batchId` CHAR(36) NOT NULL,
    `fileName` VARCHAR(255) NOT NULL,
    `storageKey` VARCHAR(191) NULL,
    `fileSize` INTEGER NOT NULL DEFAULT 0,
    `result` VARCHAR(16) NOT NULL,
    `matchedBy` VARCHAR(16) NULL,
    `membershipId` VARCHAR(191) NULL,
    `candidateIds` JSON NOT NULL,
    `message` VARCHAR(500) NULL,
    `replaceExisting` BOOLEAN NOT NULL DEFAULT false,
    `removed` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_tax_doc_files_batch_idx`(`batchId`),
    INDEX `hrms_ce_tax_doc_files_member_idx`(`membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_tax_document_requests` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `financialYear` VARCHAR(7) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'open',
    `note` VARCHAR(500) NULL,
    `requestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `fulfilledAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_tax_doc_requests_org_fy_status_idx`(`organizationId`, `financialYear`, `status`),
    UNIQUE INDEX `hrms_ce_tax_doc_requests_member_fy_key`(`membershipId`, `financialYear`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_documents` ADD CONSTRAINT `hrms_ce_tax_documents_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_documents` ADD CONSTRAINT `hrms_ce_tax_documents_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_documents` ADD CONSTRAINT `hrms_ce_tax_documents_uploadBatchId_fkey` FOREIGN KEY (`uploadBatchId`) REFERENCES `hrms_ce_tax_document_upload_batches`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_document_upload_batches` ADD CONSTRAINT `hrms_ce_tax_document_upload_batches_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_document_upload_files` ADD CONSTRAINT `hrms_ce_tax_document_upload_files_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `hrms_ce_tax_document_upload_batches`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_document_upload_files` ADD CONSTRAINT `hrms_ce_tax_document_upload_files_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_document_requests` ADD CONSTRAINT `hrms_ce_tax_document_requests_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_tax_document_requests` ADD CONSTRAINT `hrms_ce_tax_document_requests_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
