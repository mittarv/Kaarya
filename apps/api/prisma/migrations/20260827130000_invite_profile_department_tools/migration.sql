-- Lean invite + department tools + employee profile completion gate.
ALTER TABLE `hrms_ce_memberships`
  ADD COLUMN `profileComplete` BOOLEAN NOT NULL DEFAULT false;

UPDATE `hrms_ce_memberships`
SET `profileComplete` = true
WHERE `roleSlug` = 'org_admin';

CREATE TABLE `hrms_ce_department_modules` (
  `id` VARCHAR(191) NOT NULL,
  `departmentId` VARCHAR(191) NOT NULL,
  `moduleId` VARCHAR(191) NOT NULL,
  `allowed` BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `hrms_ce_department_modules_departmentId_moduleId_key`(`departmentId`, `moduleId`),
  INDEX `hrms_ce_department_modules_departmentId_idx`(`departmentId`),
  CONSTRAINT `hrms_ce_department_modules_departmentId_fkey`
    FOREIGN KEY (`departmentId`) REFERENCES `hrms_ce_departments`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
