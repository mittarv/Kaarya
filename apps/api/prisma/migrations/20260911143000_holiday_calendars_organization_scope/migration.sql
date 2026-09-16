-- Holiday calendars move to organization (instance) scope: drop entity FK.
-- Keep one calendar per country+year when duplicates exist across entities.

DELETE hc
FROM `hrms_ce_holiday_calendars` hc
INNER JOIN (
  SELECT country, year, MIN(id) AS keep_id
  FROM `hrms_ce_holiday_calendars`
  GROUP BY country, year
  HAVING COUNT(*) > 1
) dups
  ON hc.country = dups.country
 AND hc.year = dups.year
 AND hc.id <> dups.keep_id;

ALTER TABLE `hrms_ce_holiday_calendars` DROP FOREIGN KEY `hrms_ce_holiday_calendars_organizationId_fkey`;

DROP INDEX `hrms_ce_holiday_calendars_org_country_year_key` ON `hrms_ce_holiday_calendars`;
DROP INDEX `hrms_ce_holiday_calendars_organizationId_idx` ON `hrms_ce_holiday_calendars`;
DROP INDEX `hrms_ce_holiday_calendars_org_status_idx` ON `hrms_ce_holiday_calendars`;

ALTER TABLE `hrms_ce_holiday_calendars` DROP COLUMN `organizationId`;

CREATE UNIQUE INDEX `hrms_ce_holiday_calendars_country_year_key` ON `hrms_ce_holiday_calendars`(`country`, `year`);
CREATE INDEX `hrms_ce_holiday_calendars_status_idx` ON `hrms_ce_holiday_calendars`(`status`);
CREATE INDEX `hrms_ce_holiday_calendars_year_country_idx` ON `hrms_ce_holiday_calendars`(`year`, `country`);
