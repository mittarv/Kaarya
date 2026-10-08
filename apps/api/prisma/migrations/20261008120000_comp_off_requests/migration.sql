-- AlterTable
ALTER TABLE `hrms_ce_leave_types` ADD COLUMN `compOff` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `compOffValidityDays` INTEGER NOT NULL DEFAULT 90;

-- CreateTable
CREATE TABLE `hrms_ce_comp_off_requests` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `leaveTypeId` VARCHAR(191) NOT NULL,
    `workDate` DATE NOT NULL,
    `dayPortion` VARCHAR(8) NOT NULL,
    `amount` VARCHAR(16) NOT NULL,
    `reason` VARCHAR(500) NOT NULL,
    `status` ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
    `liveKey` VARCHAR(64) NOT NULL,
    `reviewedByMembershipId` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `decisionNote` VARCHAR(500) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `compOffCreditId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_comp_off_requests_compOffCreditId_key`(`compOffCreditId`),
    INDEX `hrms_ce_comp_off_requests_organizationId_status_idx`(`organizationId`, `status`),
    INDEX `hrms_ce_comp_off_requests_organizationId_membershipId_workDa_idx`(`organizationId`, `membershipId`, `workDate`),
    UNIQUE INDEX `hrms_ce_comp_off_requests_membershipId_liveKey_key`(`membershipId`, `liveKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_comp_off_usages` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `compOffCreditId` VARCHAR(191) NOT NULL,
    `leaveRequestId` VARCHAR(191) NOT NULL,
    `amount` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_comp_off_usages_leaveRequestId_idx`(`leaveRequestId`),
    INDEX `hrms_ce_comp_off_usages_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `hrms_ce_comp_off_usages_compOffCreditId_leaveRequestId_key`(`compOffCreditId`, `leaveRequestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_requests` ADD CONSTRAINT `hrms_ce_comp_off_requests_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_requests` ADD CONSTRAINT `hrms_ce_comp_off_requests_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_requests` ADD CONSTRAINT `hrms_ce_comp_off_requests_leaveTypeId_fkey` FOREIGN KEY (`leaveTypeId`) REFERENCES `hrms_ce_leave_types`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_requests` ADD CONSTRAINT `hrms_ce_comp_off_requests_reviewedByMembershipId_fkey` FOREIGN KEY (`reviewedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_requests` ADD CONSTRAINT `hrms_ce_comp_off_requests_compOffCreditId_fkey` FOREIGN KEY (`compOffCreditId`) REFERENCES `hrms_ce_comp_off_credits`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_usages` ADD CONSTRAINT `hrms_ce_comp_off_usages_compOffCreditId_fkey` FOREIGN KEY (`compOffCreditId`) REFERENCES `hrms_ce_comp_off_credits`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_comp_off_usages` ADD CONSTRAINT `hrms_ce_comp_off_usages_leaveRequestId_fkey` FOREIGN KEY (`leaveRequestId`) REFERENCES `hrms_ce_leave_requests`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

