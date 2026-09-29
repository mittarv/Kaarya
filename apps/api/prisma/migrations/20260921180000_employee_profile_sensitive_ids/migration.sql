-- These columns were added to schema.prisma with the Operations PRD but never
-- shipped in a migration. Prisma still SELECTs them on employee-profile
-- upserts, so invite accept 500s on databases that only applied migrate deploy.

SET @db := DATABASE();

SET @exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'hrms_ce_employee_profiles'
    AND COLUMN_NAME = 'bankAccountNumber'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `hrms_ce_employee_profiles` ADD COLUMN `bankAccountNumber` VARCHAR(64) NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'hrms_ce_employee_profiles'
    AND COLUMN_NAME = 'governmentId'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `hrms_ce_employee_profiles` ADD COLUMN `governmentId` VARCHAR(64) NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'hrms_ce_employee_profiles'
    AND COLUMN_NAME = 'taxIdentifier'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `hrms_ce_employee_profiles` ADD COLUMN `taxIdentifier` VARCHAR(64) NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
