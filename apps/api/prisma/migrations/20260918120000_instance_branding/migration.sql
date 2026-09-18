-- CreateTable
CREATE TABLE `hrms_ce_instance_branding` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `colorScheme` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Seed from the oldest ACTIVE entity palette when one exists.
INSERT INTO `hrms_ce_instance_branding` (`id`, `colorScheme`, `updatedAt`)
SELECT 1, `colorScheme`, CURRENT_TIMESTAMP(3)
FROM `hrms_ce_organizations`
WHERE `status` = 'ACTIVE'
ORDER BY `createdAt` ASC
LIMIT 1;

-- Fall back to the default linen-navy palette when no ACTIVE entity exists.
INSERT INTO `hrms_ce_instance_branding` (`id`, `colorScheme`, `updatedAt`)
SELECT
  1,
  CAST('{"tokens":[{"key":"primary","label":"Primary","value":"#033348","source":"picked"},{"key":"secondary","label":"Secondary","value":"#cc3366","source":"picked"},{"key":"accent","label":"Accent","value":"#12b9b4","source":"picked"},{"key":"surface","label":"Surface","value":"#f4eee6","source":"picked"}]}' AS JSON),
  CURRENT_TIMESTAMP(3)
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `hrms_ce_instance_branding` WHERE `id` = 1);

-- AlterTable
ALTER TABLE `hrms_ce_organizations` DROP COLUMN `colorScheme`;
