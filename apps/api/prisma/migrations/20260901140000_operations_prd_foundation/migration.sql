-- HRMS-16/19/20/22/23/24 foundation: reports-to, documents, sensitivity, policies

ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `reportsToMembershipId` VARCHAR(191) NULL,
  ADD INDEX `hrms_ce_memberships_reportsToMembershipId_idx` (`reportsToMembershipId`);

ALTER TABLE `hrms_ce_memberships`
  ADD CONSTRAINT `hrms_ce_memberships_reportsToMembershipId_fkey`
  FOREIGN KEY (`reportsToMembershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_departments`
  ADD COLUMN `status` VARCHAR(32) NOT NULL DEFAULT 'active';

CREATE TABLE `hrms_ce_field_sensitivity_settings` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `fieldKey` VARCHAR(191) NOT NULL,
  `sensitive` BOOLEAN NOT NULL DEFAULT true,
  `maskPattern` VARCHAR(32) NOT NULL DEFAULT 'last4',
  `revealRequiresReason` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_field_sensitivity_settings_organizationId_fieldKey_key`(`organizationId`, `fieldKey`),
  INDEX `hrms_ce_field_sensitivity_settings_organizationId_idx`(`organizationId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_field_sensitivity_settings`
  ADD CONSTRAINT `hrms_ce_field_sensitivity_settings_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `hrms_ce_employee_documents` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `fileName` VARCHAR(255) NOT NULL,
  `mimeType` VARCHAR(127) NOT NULL,
  `fileSize` INTEGER NOT NULL,
  `storageKey` VARCHAR(512) NOT NULL,
  `uploadedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_employee_documents_organizationId_membershipId_idx`(`organizationId`, `membershipId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_employee_documents`
  ADD CONSTRAINT `hrms_ce_employee_documents_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_employee_documents`
  ADD CONSTRAINT `hrms_ce_employee_documents_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_employee_documents`
  ADD CONSTRAINT `hrms_ce_employee_documents_uploadedByUserId_fkey`
  FOREIGN KEY (`uploadedByUserId`) REFERENCES `hrms_ce_users`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `hrms_ce_leave_types` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `nameKey` VARCHAR(191) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `description` VARCHAR(500) NULL,
  `paid` BOOLEAN NOT NULL DEFAULT true,
  `annualAllowance` INTEGER NOT NULL,
  `carryForward` BOOLEAN NOT NULL DEFAULT false,
  `maxCarryForward` INTEGER NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_leave_types_organizationId_code_key`(`organizationId`, `code`),
  UNIQUE INDEX `hrms_ce_leave_types_organizationId_nameKey_key`(`organizationId`, `nameKey`),
  INDEX `hrms_ce_leave_types_organizationId_idx`(`organizationId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_leave_types`
  ADD CONSTRAINT `hrms_ce_leave_types_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `hrms_ce_holiday_calendars` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NULL,
  `name` VARCHAR(191) NOT NULL,
  `year` INTEGER NOT NULL,
  `country` VARCHAR(64) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_holiday_calendars_organizationId_idx`(`organizationId`),
  INDEX `hrms_ce_holiday_calendars_companyId_idx`(`companyId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_holiday_calendars`
  ADD CONSTRAINT `hrms_ce_holiday_calendars_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_holiday_calendars`
  ADD CONSTRAINT `hrms_ce_holiday_calendars_companyId_fkey`
  FOREIGN KEY (`companyId`) REFERENCES `hrms_ce_companies`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `hrms_ce_holidays` (
  `id` VARCHAR(191) NOT NULL,
  `calendarId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `date` DATE NOT NULL,
  `optional` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `hrms_ce_holidays_calendarId_date_idx`(`calendarId`, `date`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_holidays`
  ADD CONSTRAINT `hrms_ce_holidays_calendarId_fkey`
  FOREIGN KEY (`calendarId`) REFERENCES `hrms_ce_holiday_calendars`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `hrms_ce_shift_types` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `nameKey` VARCHAR(191) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `startTime` VARCHAR(8) NOT NULL,
  `endTime` VARCHAR(8) NOT NULL,
  `workingDays` JSON NOT NULL,
  `breakMinutes` INTEGER NOT NULL DEFAULT 0,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `hrms_ce_shift_types_organizationId_code_key`(`organizationId`, `code`),
  UNIQUE INDEX `hrms_ce_shift_types_organizationId_nameKey_key`(`organizationId`, `nameKey`),
  INDEX `hrms_ce_shift_types_organizationId_idx`(`organizationId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_shift_types`
  ADD CONSTRAINT `hrms_ce_shift_types_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
