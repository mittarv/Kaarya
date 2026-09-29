-- Branding moved to hrms_ce_instance_branding (20260918120000).
-- hrms_dev still has a leftover NOT NULL organizations.colorScheme from out-of-band
-- repair migrations, which breaks entity create (Prisma no longer writes the column).

SET @exist := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'hrms_ce_organizations'
    AND COLUMN_NAME = 'colorScheme'
);

SET @sql := IF(
  @exist > 0,
  'ALTER TABLE `hrms_ce_organizations` DROP COLUMN `colorScheme`',
  'SELECT 1'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
