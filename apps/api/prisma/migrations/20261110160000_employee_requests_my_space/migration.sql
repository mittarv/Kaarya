-- CreateTable
CREATE TABLE `hrms_ce_employee_request_types` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `description` TEXT NULL,
    `reviewerPermission` VARCHAR(32) NOT NULL DEFAULT 'hr',
    `attachmentRequired` BOOLEAN NOT NULL DEFAULT false,
    `needsAddressedTo` BOOLEAN NOT NULL DEFAULT false,
    `needsRequiredBy` BOOLEAN NOT NULL DEFAULT false,
    `needsFinancialYear` BOOLEAN NOT NULL DEFAULT false,
    `responseDocumentRequired` BOOLEAN NOT NULL DEFAULT false,
    `allowMultipleOpen` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_emp_req_type_org_cat_status_idx`(`organizationId`, `category`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_requests` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(32) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `requestTypeId` CHAR(36) NOT NULL,
    `details` TEXT NOT NULL,
    `addressedTo` VARCHAR(255) NULL,
    `requiredBy` DATE NULL,
    `financialYear` VARCHAR(16) NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `assignedToMembershipId` VARCHAR(191) NULL,
    `decidedByUserId` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `decisionReason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_emp_req_org_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_emp_req_member_status_idx`(`membershipId`, `status`),
    INDEX `hrms_ce_emp_req_type_idx`(`requestTypeId`),
    UNIQUE INDEX `hrms_ce_emp_req_org_ref_key`(`organizationId`, `reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_request_comments` (
    `id` CHAR(36) NOT NULL,
    `requestId` CHAR(36) NOT NULL,
    `authorUserId` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_emp_req_comment_req_created_idx`(`requestId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_request_attachments` (
    `id` CHAR(36) NOT NULL,
    `requestId` CHAR(36) NOT NULL,
    `commentId` CHAR(36) NULL,
    `kind` VARCHAR(32) NOT NULL DEFAULT 'submission',
    `fileName` VARCHAR(255) NOT NULL,
    `mimeType` VARCHAR(128) NOT NULL,
    `fileSize` INTEGER NOT NULL,
    `storageKey` VARCHAR(512) NOT NULL,
    `uploadedByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_emp_req_att_req_kind_idx`(`requestId`, `kind`),
    INDEX `hrms_ce_emp_req_att_comment_idx`(`commentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_request_events` (
    `id` CHAR(36) NOT NULL,
    `requestId` CHAR(36) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `actorUserId` VARCHAR(191) NOT NULL,
    `fromStatus` VARCHAR(32) NULL,
    `toStatus` VARCHAR(32) NULL,
    `metadata` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_emp_req_event_req_created_idx`(`requestId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_request_indexes` (
    `id` CHAR(36) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `sourceType` VARCHAR(32) NOT NULL,
    `sourceId` VARCHAR(64) NOT NULL,
    `reference` VARCHAR(64) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `requestTypeLabel` VARCHAR(128) NOT NULL,
    `commonStatus` VARCHAR(32) NOT NULL,
    `nativeStatus` VARCHAR(64) NOT NULL,
    `assignedToMembershipId` VARCHAR(191) NULL,
    `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_req_idx_org_member_status_idx`(`organizationId`, `membershipId`, `commonStatus`),
    INDEX `hrms_ce_req_idx_org_status_idx`(`organizationId`, `commonStatus`),
    UNIQUE INDEX `hrms_ce_req_idx_source_key`(`sourceType`, `sourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_types` ADD CONSTRAINT `hrms_ce_employee_request_types_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_requests` ADD CONSTRAINT `hrms_ce_employee_requests_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_requests` ADD CONSTRAINT `hrms_ce_employee_requests_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_requests` ADD CONSTRAINT `hrms_ce_employee_requests_requestTypeId_fkey` FOREIGN KEY (`requestTypeId`) REFERENCES `hrms_ce_employee_request_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_requests` ADD CONSTRAINT `hrms_ce_employee_requests_assignedToMembershipId_fkey` FOREIGN KEY (`assignedToMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_requests` ADD CONSTRAINT `hrms_ce_employee_requests_decidedByUserId_fkey` FOREIGN KEY (`decidedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_comments` ADD CONSTRAINT `hrms_ce_employee_request_comments_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `hrms_ce_employee_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_comments` ADD CONSTRAINT `hrms_ce_employee_request_comments_authorUserId_fkey` FOREIGN KEY (`authorUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_attachments` ADD CONSTRAINT `hrms_ce_employee_request_attachments_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `hrms_ce_employee_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_attachments` ADD CONSTRAINT `hrms_ce_employee_request_attachments_commentId_fkey` FOREIGN KEY (`commentId`) REFERENCES `hrms_ce_employee_request_comments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_attachments` ADD CONSTRAINT `hrms_ce_employee_request_attachments_uploadedByUserId_fkey` FOREIGN KEY (`uploadedByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_events` ADD CONSTRAINT `hrms_ce_employee_request_events_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `hrms_ce_employee_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_employee_request_events` ADD CONSTRAINT `hrms_ce_employee_request_events_actorUserId_fkey` FOREIGN KEY (`actorUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_request_indexes` ADD CONSTRAINT `hrms_ce_request_indexes_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_request_indexes` ADD CONSTRAINT `hrms_ce_request_indexes_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
