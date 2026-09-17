-- Restore a display name on holiday calendars (unique scope stays country + year).
ALTER TABLE `hrms_ce_holiday_calendars` ADD COLUMN `name` VARCHAR(120) NULL;

UPDATE `hrms_ce_holiday_calendars`
SET `name` = CONCAT(`country`, ' ', `year`)
WHERE `name` IS NULL OR `name` = '';

ALTER TABLE `hrms_ce_holiday_calendars` MODIFY `name` VARCHAR(120) NOT NULL;
