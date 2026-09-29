-- HRMS-46: Reimbursement categories, claims, events, settings (entityId).

CREATE TABLE `hrms_ce_reimbursement_settings` (
    `entityId` VARCHAR(191) NOT NULL,
    `financeThreshold` DECIMAL(18, 2) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`entityId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_reimbursement_categories` (
    `id` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `nameKey` VARCHAR(120) NOT NULL,
    `policyLimit` DECIMAL(18, 2) NULL,
    `limitType` VARCHAR(16) NOT NULL DEFAULT 'per_claim',
    `excessPolicy` VARCHAR(32) NOT NULL DEFAULT 'block',
    `receiptRequired` BOOLEAN NOT NULL DEFAULT true,
    `taxable` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `description` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_reimb_cat_entity_name_key`(`entityId`, `nameKey`),
    INDEX `hrms_ce_reimb_cat_entity_status_idx`(`entityId`, `status`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_reimbursement_claims` (
    `id` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `categoryId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(32) NOT NULL,
    `expenseDate` DATE NOT NULL,
    `description` VARCHAR(1000) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `amountClaimed` DECIMAL(18, 2) NOT NULL,
    `amountApproved` DECIMAL(18, 2) NULL,
    `exceededLimit` BOOLEAN NOT NULL DEFAULT false,
    `receiptStorageKey` VARCHAR(191) NULL,
    `receiptFileName` VARCHAR(255) NULL,
    `receiptMimeType` VARCHAR(120) NULL,
    `receiptFileSize` INTEGER NULL,
    `reviewerComment` VARCHAR(1000) NULL,
    `resubmittedFromId` VARCHAR(191) NULL,
    `payrollCycleId` VARCHAR(191) NULL,
    `payrollRecordId` VARCHAR(191) NULL,
    `paidAt` DATETIME(3) NULL,
    `submittedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_reimb_claim_entity_status_idx`(`entityId`, `status`),
    INDEX `hrms_ce_reimb_claim_member_date_idx`(`entityId`, `membershipId`, `expenseDate`),
    INDEX `hrms_ce_reimb_claim_cat_date_idx`(`entityId`, `categoryId`, `expenseDate`),
    INDEX `hrms_ce_reimb_claim_member_status_idx`(`membershipId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_reimbursement_claim_events` (
    `id` VARCHAR(191) NOT NULL,
    `claimId` VARCHAR(191) NOT NULL,
    `actorUserId` VARCHAR(191) NULL,
    `action` VARCHAR(32) NOT NULL,
    `fromStatus` VARCHAR(32) NULL,
    `toStatus` VARCHAR(32) NULL,
    `amountClaimed` DECIMAL(18, 2) NULL,
    `amountApproved` DECIMAL(18, 2) NULL,
    `comment` VARCHAR(1000) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_reimb_event_claim_time_idx`(`claimId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_reimbursement_settings` ADD CONSTRAINT `hrms_ce_reimb_settings_entity_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_categories` ADD CONSTRAINT `hrms_ce_reimb_cat_entity_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_claims` ADD CONSTRAINT `hrms_ce_reimb_claim_entity_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_claims` ADD CONSTRAINT `hrms_ce_reimb_claim_member_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_claims` ADD CONSTRAINT `hrms_ce_reimb_claim_cat_fkey` FOREIGN KEY (`categoryId`) REFERENCES `hrms_ce_reimbursement_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_claims` ADD CONSTRAINT `hrms_ce_reimb_claim_resub_fkey` FOREIGN KEY (`resubmittedFromId`) REFERENCES `hrms_ce_reimbursement_claims`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_reimbursement_claim_events` ADD CONSTRAINT `hrms_ce_reimb_event_claim_fkey` FOREIGN KEY (`claimId`) REFERENCES `hrms_ce_reimbursement_claims`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
