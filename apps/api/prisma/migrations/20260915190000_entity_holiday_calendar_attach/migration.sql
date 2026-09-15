-- Attach instance holiday calendars to entities (tenants).

CREATE TABLE `hrms_ce_organization_holiday_calendars` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `calendarId` VARCHAR(191) NOT NULL,
  `isDefault` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `hrms_ce_org_hol_cals_org_cal_key`(`organizationId`, `calendarId`),
  INDEX `hrms_ce_org_hol_cals_org_idx`(`organizationId`),
  INDEX `hrms_ce_org_hol_cals_cal_idx`(`calendarId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_organization_holiday_calendars`
  ADD CONSTRAINT `hrms_ce_org_hol_cals_org_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_organization_holiday_calendars`
  ADD CONSTRAINT `hrms_ce_org_hol_cals_cal_fkey`
  FOREIGN KEY (`calendarId`) REFERENCES `hrms_ce_holiday_calendars`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
