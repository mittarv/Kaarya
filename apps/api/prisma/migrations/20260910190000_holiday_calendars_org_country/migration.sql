-- HRMS-60: org + country + year holiday calendars; typed holidays; drop company link.

-- Holiday type + description
ALTER TABLE `hrms_ce_holidays`
  ADD COLUMN `holidayType` VARCHAR(32) NOT NULL DEFAULT 'public',
  ADD COLUMN `description` VARCHAR(500) NULL;

UPDATE `hrms_ce_holidays`
SET `holidayType` = CASE WHEN `optional` = true THEN 'optional' ELSE 'public' END;

ALTER TABLE `hrms_ce_holidays` DROP COLUMN `optional`;

-- Calendar: drop company, require country ISO-2, unique scope
ALTER TABLE `hrms_ce_holiday_calendars` DROP FOREIGN KEY `hrms_ce_holiday_calendars_companyId_fkey`;
DROP INDEX `hrms_ce_holiday_calendars_companyId_idx` ON `hrms_ce_holiday_calendars`;
ALTER TABLE `hrms_ce_holiday_calendars` DROP COLUMN `companyId`;

UPDATE `hrms_ce_holiday_calendars`
SET `country` = 'XX'
WHERE `country` IS NULL OR TRIM(`country`) = '';

UPDATE `hrms_ce_holiday_calendars`
SET `country` = UPPER(LEFT(`country`, 2));

ALTER TABLE `hrms_ce_holiday_calendars`
  MODIFY `country` VARCHAR(2) NOT NULL;

-- Resolve duplicate (organizationId, country, year) before unique index:
-- 1) drop empty newer duplicates
-- 2) shift remaining colliding newer rows to year+3000 so holidays are preserved (admin remaps)
DELETE c2 FROM `hrms_ce_holiday_calendars` c2
INNER JOIN `hrms_ce_holiday_calendars` c1
  ON c1.organizationId = c2.organizationId
 AND c1.country = c2.country
 AND c1.year = c2.year
 AND c1.createdAt < c2.createdAt
LEFT JOIN `hrms_ce_holidays` h ON h.calendarId = c2.id
WHERE h.id IS NULL;

UPDATE `hrms_ce_holiday_calendars` c2
INNER JOIN `hrms_ce_holiday_calendars` c1
  ON c1.organizationId = c2.organizationId
 AND c1.country = c2.country
 AND c1.year = c2.year
 AND c1.createdAt < c2.createdAt
SET c2.year = c2.year + 3000,
    c2.name = CONCAT(c2.name, ' (migrated)');

CREATE UNIQUE INDEX `hrms_ce_holiday_calendars_org_country_year_key`
  ON `hrms_ce_holiday_calendars` (`organizationId`, `country`, `year`);

CREATE INDEX `hrms_ce_holiday_calendars_org_status_idx`
  ON `hrms_ce_holiday_calendars` (`organizationId`, `status`);

-- Unique holiday date per calendar (dedupe keep oldest)
DELETE h2 FROM `hrms_ce_holidays` h2
INNER JOIN `hrms_ce_holidays` h1
  ON h1.calendarId = h2.calendarId
 AND h1.date = h2.date
 AND h1.createdAt < h2.createdAt;

CREATE UNIQUE INDEX `hrms_ce_holidays_calendarId_date_key`
  ON `hrms_ce_holidays` (`calendarId`, `date`);
