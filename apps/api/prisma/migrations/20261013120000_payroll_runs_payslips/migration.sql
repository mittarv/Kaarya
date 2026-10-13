-- CreateTable
CREATE TABLE `hrms_ce_payroll_runs` (
    `id` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `periodYear` INTEGER NOT NULL,
    `periodMonth` INTEGER NOT NULL,
    `periodStart` DATE NOT NULL,
    `periodEnd` DATE NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `excluded` JSON NOT NULL,
    `calculatedAt` DATETIME(3) NOT NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_payroll_runs_entity_period_key`(`entityId`, `periodYear`, `periodMonth`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_payslips` (
    `id` CHAR(36) NOT NULL,
    `runId` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `daysInPeriod` INTEGER NOT NULL,
    `employedDays` DECIMAL(6, 2) NOT NULL,
    `unpaidLeaveDays` DECIMAL(6, 2) NOT NULL,
    `manualLopDays` DECIMAL(6, 2) NOT NULL DEFAULT 0,
    `unassignedDays` DECIMAL(6, 2) NOT NULL DEFAULT 0,
    `paidDays` DECIMAL(6, 2) NOT NULL,
    `monthlyCtc` DECIMAL(18, 2) NOT NULL,
    `grossEarnings` DECIMAL(18, 2) NOT NULL,
    `totalDeductions` DECIMAL(18, 2) NOT NULL,
    `reimbursementTotal` DECIMAL(18, 2) NOT NULL,
    `employerContributions` DECIMAL(18, 2) NOT NULL,
    `lopAmount` DECIMAL(18, 2) NOT NULL,
    `netPay` DECIMAL(18, 2) NOT NULL,
    `employee` JSON NOT NULL,
    `notes` JSON NOT NULL,
    `skipReason` VARCHAR(500) NULL,
    `calculatedAt` DATETIME(3) NOT NULL,
    `finalizedAt` DATETIME(3) NULL,
    `finalizedByUserId` VARCHAR(191) NULL,
    `publishedAt` DATETIME(3) NULL,
    `publishedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_payslips_member_status_idx`(`entityId`, `membershipId`, `status`),
    INDEX `hrms_ce_payslips_run_status_idx`(`runId`, `status`),
    UNIQUE INDEX `hrms_ce_payslips_run_member_key`(`runId`, `membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_payslip_items` (
    `id` CHAR(36) NOT NULL,
    `payslipId` CHAR(36) NOT NULL,
    `section` VARCHAR(24) NOT NULL,
    `source` VARCHAR(16) NOT NULL,
    `label` VARCHAR(160) NOT NULL,
    `componentId` VARCHAR(191) NULL,
    `sourceId` VARCHAR(191) NULL,
    `payFrequency` VARCHAR(16) NULL,
    `monthlyRate` DECIMAL(18, 2) NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `taxable` BOOLEAN NOT NULL DEFAULT false,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `hrms_ce_payslip_items_slip_order_idx`(`payslipId`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_payslip_adjustments` (
    `id` CHAR(36) NOT NULL,
    `payslipId` CHAR(36) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `taxable` BOOLEAN NOT NULL DEFAULT true,
    `note` VARCHAR(500) NULL,
    `createdByUserId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_payslip_adjustments_slip_idx`(`payslipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_payroll_runs` ADD CONSTRAINT `hrms_ce_payroll_runs_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_payslips` ADD CONSTRAINT `hrms_ce_payslips_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `hrms_ce_payroll_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_payslips` ADD CONSTRAINT `hrms_ce_payslips_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_payslips` ADD CONSTRAINT `hrms_ce_payslips_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_payslip_items` ADD CONSTRAINT `hrms_ce_payslip_items_payslipId_fkey` FOREIGN KEY (`payslipId`) REFERENCES `hrms_ce_payslips`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_payslip_adjustments` ADD CONSTRAINT `hrms_ce_payslip_adjustments_payslipId_fkey` FOREIGN KEY (`payslipId`) REFERENCES `hrms_ce_payslips`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

