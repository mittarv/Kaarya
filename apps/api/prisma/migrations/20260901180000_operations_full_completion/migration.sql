-- Partial apply: membership/profile/sensitivity columns may already exist from a prior attempt.
-- Custom field tables use short index names for MySQL identifier limits.

CREATE TABLE IF NOT EXISTS `hrms_ce_employee_custom_field_definitions` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `fieldKey` VARCHAR(191) NOT NULL,
  `label` VARCHAR(191) NOT NULL,
  `defaultSensitive` BOOLEAN NOT NULL DEFAULT true,
  `sensitivityLevel` VARCHAR(32) NOT NULL DEFAULT 'sensitive',
  `maskPattern` VARCHAR(32) NOT NULL DEFAULT 'full',
  `maskFirstN` INT NULL,
  `revealRequiresReason` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `hrms_ce_emp_cfield_def_org_key`(`organizationId`, `fieldKey`),
  INDEX `hrms_ce_emp_cfield_def_org_idx`(`organizationId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hrms_ce_employee_custom_field_values` (
  `id` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `definitionId` VARCHAR(191) NOT NULL,
  `value` TEXT NOT NULL,

  UNIQUE INDEX `hrms_ce_emp_cfield_val_mem_def`(`membershipId`, `definitionId`),
  INDEX `hrms_ce_emp_cfield_val_def_idx`(`definitionId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Foreign keys (ignore if tables/constraints already exist from manual repair)
SET @fk_def := (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'hrms_ce_employee_custom_field_definitions'
    AND CONSTRAINT_NAME = 'hrms_ce_emp_cfield_def_org_fkey'
);
SET @sql_def := IF(
  @fk_def = 0,
  'ALTER TABLE `hrms_ce_employee_custom_field_definitions` ADD CONSTRAINT `hrms_ce_emp_cfield_def_org_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
  'SELECT 1'
);
PREPARE stmt FROM @sql_def;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @fk_mem := (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'hrms_ce_employee_custom_field_values'
    AND CONSTRAINT_NAME = 'hrms_ce_emp_cfield_val_mem_fkey'
);
SET @sql_mem := IF(
  @fk_mem = 0,
  'ALTER TABLE `hrms_ce_employee_custom_field_values` ADD CONSTRAINT `hrms_ce_emp_cfield_val_mem_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
  'SELECT 1'
);
PREPARE stmt FROM @sql_mem;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @fk_def2 := (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'hrms_ce_employee_custom_field_values'
    AND CONSTRAINT_NAME = 'hrms_ce_emp_cfield_val_def_fkey'
);
SET @sql_def2 := IF(
  @fk_def2 = 0,
  'ALTER TABLE `hrms_ce_employee_custom_field_values` ADD CONSTRAINT `hrms_ce_emp_cfield_val_def_fkey` FOREIGN KEY (`definitionId`) REFERENCES `hrms_ce_employee_custom_field_definitions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
  'SELECT 1'
);
PREPARE stmt FROM @sql_def2;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
