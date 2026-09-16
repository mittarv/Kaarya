-- Holiday calendars are uniquely identified by country + year; drop the unused name.
ALTER TABLE `hrms_ce_holiday_calendars` DROP COLUMN `name`;
