-- HRMS-40 slices 1–2: leave/attendance foundation (policy enrichments + ops tables)

-- LeaveType enrichments
ALTER TABLE `hrms_ce_leave_types`
  ADD COLUMN `negativeBalanceAllowed` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `halfDayAllowed` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `accrualFrequency` VARCHAR(191) NULL,
  ADD COLUMN `effectiveOn` DATE NULL,
  ADD INDEX `hrms_ce_leave_types_organizationId_status_idx`(`organizationId`, `status`);

-- ShiftType policy JSON knobs
ALTER TABLE `hrms_ce_shift_types`
  ADD COLUMN `lateMarkRule` JSON NULL,
  ADD COLUMN `overtimeRule` JSON NULL;

-- Leave requests
CREATE TABLE `hrms_ce_leave_requests` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `leaveTypeId` VARCHAR(191) NOT NULL,
  `startDate` DATE NOT NULL,
  `endDate` DATE NOT NULL,
  `startHalfDay` VARCHAR(191) NULL,
  `endHalfDay` VARCHAR(191) NULL,
  `dayCount` VARCHAR(16) NOT NULL,
  `status` ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  `balanceAtSubmit` VARCHAR(16) NOT NULL,
  `reason` TEXT NULL,
  `approvedByMembershipId` VARCHAR(191) NULL,
  `approvedAt` DATETIME(3) NULL,
  `decisionNote` VARCHAR(500) NULL,
  `cancelledAt` DATETIME(3) NULL,
  `cancelledByMembershipId` VARCHAR(191) NULL,
  `cancelReason` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_leave_requests_organizationId_membershipId_startDate_idx`(`organizationId`, `membershipId`, `startDate`),
  INDEX `hrms_ce_leave_requests_organizationId_status_idx`(`organizationId`, `status`),
  INDEX `hrms_ce_leave_requests_leaveTypeId_idx`(`leaveTypeId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_leave_requests`
  ADD CONSTRAINT `hrms_ce_leave_requests_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_requests`
  ADD CONSTRAINT `hrms_ce_leave_requests_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_requests`
  ADD CONSTRAINT `hrms_ce_leave_requests_leaveTypeId_fkey`
  FOREIGN KEY (`leaveTypeId`) REFERENCES `hrms_ce_leave_types`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_requests`
  ADD CONSTRAINT `hrms_ce_leave_requests_approvedByMembershipId_fkey`
  FOREIGN KEY (`approvedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_requests`
  ADD CONSTRAINT `hrms_ce_leave_requests_cancelledByMembershipId_fkey`
  FOREIGN KEY (`cancelledByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Immutable leave balance ledger
CREATE TABLE `hrms_ce_leave_balance_ledger` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `leaveTypeId` VARCHAR(191) NOT NULL,
  `amount` VARCHAR(16) NOT NULL,
  `entryType` ENUM('opening', 'adjustment', 'request_debit', 'request_credit', 'comp_off', 'carry_forward') NOT NULL,
  `sourceType` VARCHAR(191) NOT NULL,
  `sourceId` VARCHAR(191) NOT NULL,
  `note` VARCHAR(500) NULL,
  `effectiveFrom` DATE NULL,
  `effectiveTo` DATE NULL,
  `createdByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `hrms_ce_leave_balance_ledger_sourceType_sourceId_entryType_key`(`sourceType`, `sourceId`, `entryType`),
  INDEX `hrms_ce_leave_ledger_org_mem_type_idx`(`organizationId`, `membershipId`, `leaveTypeId`),
  INDEX `hrms_ce_leave_ledger_mem_type_created_idx`(`membershipId`, `leaveTypeId`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_leave_balance_ledger`
  ADD CONSTRAINT `hrms_ce_leave_balance_ledger_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_balance_ledger`
  ADD CONSTRAINT `hrms_ce_leave_balance_ledger_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_leave_balance_ledger`
  ADD CONSTRAINT `hrms_ce_leave_balance_ledger_leaveTypeId_fkey`
  FOREIGN KEY (`leaveTypeId`) REFERENCES `hrms_ce_leave_types`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Attendance day records
CREATE TABLE `hrms_ce_attendance_records` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `workDate` DATE NOT NULL,
  `shiftTypeId` VARCHAR(191) NULL,
  `leaveRequestId` VARCHAR(191) NULL,
  `checkIn` DATETIME(3) NULL,
  `checkOut` DATETIME(3) NULL,
  `status` ENUM('present', 'late', 'absent', 'on_leave', 'weekly_off', 'holiday', 'half_day') NOT NULL DEFAULT 'present',
  `statusNote` VARCHAR(500) NULL,
  `statusSource` VARCHAR(191) NULL DEFAULT 'engine',
  `locked` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_attendance_records_membershipId_workDate_key`(`membershipId`, `workDate`),
  INDEX `hrms_ce_attendance_org_mem_date_idx`(`organizationId`, `membershipId`, `workDate`),
  INDEX `hrms_ce_attendance_records_organizationId_workDate_status_idx`(`organizationId`, `workDate`, `status`),
  INDEX `hrms_ce_attendance_records_leaveRequestId_idx`(`leaveRequestId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_attendance_records`
  ADD CONSTRAINT `hrms_ce_attendance_records_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_records`
  ADD CONSTRAINT `hrms_ce_attendance_records_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_records`
  ADD CONSTRAINT `hrms_ce_attendance_records_shiftTypeId_fkey`
  FOREIGN KEY (`shiftTypeId`) REFERENCES `hrms_ce_shift_types`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_records`
  ADD CONSTRAINT `hrms_ce_attendance_records_leaveRequestId_fkey`
  FOREIGN KEY (`leaveRequestId`) REFERENCES `hrms_ce_leave_requests`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Attendance regularization requests
CREATE TABLE `hrms_ce_attendance_regularizations` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `attendanceRecordId` VARCHAR(191) NOT NULL,
  `proposedCheckIn` DATETIME(3) NULL,
  `proposedCheckOut` DATETIME(3) NULL,
  `proposedStatus` ENUM('present', 'late', 'absent', 'on_leave', 'weekly_off', 'holiday', 'half_day') NULL,
  `reason` VARCHAR(500) NOT NULL,
  `status` ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  `approvedByMembershipId` VARCHAR(191) NULL,
  `approvedAt` DATETIME(3) NULL,
  `decisionNote` VARCHAR(500) NULL,
  `cancelledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_attendance_regs_org_mem_idx`(`organizationId`, `membershipId`),
  INDEX `hrms_ce_attendance_regularizations_organizationId_status_idx`(`organizationId`, `status`),
  INDEX `hrms_ce_attendance_regularizations_attendanceRecordId_idx`(`attendanceRecordId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_attendance_regularizations`
  ADD CONSTRAINT `hrms_ce_attendance_regularizations_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_regularizations`
  ADD CONSTRAINT `hrms_ce_attendance_regularizations_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_regularizations`
  ADD CONSTRAINT `hrms_ce_attendance_regularizations_attendanceRecordId_fkey`
  FOREIGN KEY (`attendanceRecordId`) REFERENCES `hrms_ce_attendance_records`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_regularizations`
  ADD CONSTRAINT `hrms_ce_attendance_regularizations_approvedByMembershipId_fkey`
  FOREIGN KEY (`approvedByMembershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Attendance correction history
CREATE TABLE `hrms_ce_attendance_corrections` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `attendanceRecordId` VARCHAR(191) NOT NULL,
  `beforeValues` JSON NOT NULL,
  `afterValues` JSON NOT NULL,
  `changedFields` JSON NOT NULL,
  `reason` VARCHAR(500) NULL,
  `actorUserId` VARCHAR(191) NULL,
  `actorName` VARCHAR(191) NOT NULL,
  `source` VARCHAR(191) NOT NULL DEFAULT 'manual',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `hrms_ce_attendance_corrections_organizationId_membershipId_idx`(`organizationId`, `membershipId`),
  INDEX `hrms_ce_attendance_corrections_attendanceRecordId_createdAt_idx`(`attendanceRecordId`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_attendance_corrections`
  ADD CONSTRAINT `hrms_ce_attendance_corrections_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_corrections`
  ADD CONSTRAINT `hrms_ce_attendance_corrections_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_corrections`
  ADD CONSTRAINT `hrms_ce_attendance_corrections_attendanceRecordId_fkey`
  FOREIGN KEY (`attendanceRecordId`) REFERENCES `hrms_ce_attendance_records`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Payroll period locks
CREATE TABLE `hrms_ce_payroll_period_locks` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `periodName` VARCHAR(191) NOT NULL,
  `startDate` DATE NOT NULL,
  `endDate` DATE NOT NULL,
  `locked` BOOLEAN NOT NULL DEFAULT true,
  `lockedById` VARCHAR(191) NULL,
  `lockedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `unlockReason` VARCHAR(500) NULL,
  `unlockedById` VARCHAR(191) NULL,
  `unlockedAt` DATETIME(3) NULL,
  INDEX `hrms_ce_payroll_locks_org_dates_idx`(`organizationId`, `startDate`, `endDate`),
  UNIQUE INDEX `hrms_ce_payroll_period_locks_organizationId_periodName_key`(`organizationId`, `periodName`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_payroll_period_locks`
  ADD CONSTRAINT `hrms_ce_payroll_period_locks_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Comp-off credits (single balance path into ledger)
CREATE TABLE `hrms_ce_comp_off_credits` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `leaveTypeId` VARCHAR(191) NOT NULL,
  `sourceWorkDate` DATE NOT NULL,
  `sourceNote` VARCHAR(500) NULL,
  `amount` VARCHAR(16) NOT NULL,
  `status` ENUM('available', 'consumed', 'expired') NOT NULL DEFAULT 'available',
  `consumedAmount` VARCHAR(16) NOT NULL DEFAULT '0.00',
  `expiresOn` DATE NULL,
  `creditedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_comp_off_credits_membershipId_sourceWorkDate_key`(`membershipId`, `sourceWorkDate`),
  INDEX `hrms_ce_comp_off_credits_organizationId_membershipId_status_idx`(`organizationId`, `membershipId`, `status`),
  INDEX `hrms_ce_comp_off_credits_membershipId_leaveTypeId_status_idx`(`membershipId`, `leaveTypeId`, `status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_comp_off_credits`
  ADD CONSTRAINT `hrms_ce_comp_off_credits_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_comp_off_credits`
  ADD CONSTRAINT `hrms_ce_comp_off_credits_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_comp_off_credits`
  ADD CONSTRAINT `hrms_ce_comp_off_credits_leaveTypeId_fkey`
  FOREIGN KEY (`leaveTypeId`) REFERENCES `hrms_ce_leave_types`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;
