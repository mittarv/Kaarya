-- CreateTable
CREATE TABLE `hrms_ce_designation_permissions` (
    `id` VARCHAR(191) NOT NULL,
    `designationId` VARCHAR(191) NOT NULL,
    `permission` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'ORGANIZATION',

    UNIQUE INDEX `hrms_ce_designation_permissions_designationId_permission_key`(`designationId`, `permission`),
    INDEX `hrms_ce_designation_permissions_designationId_idx`(`designationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_designation_permissions` ADD CONSTRAINT `hrms_ce_designation_permissions_designationId_fkey` FOREIGN KEY (`designationId`) REFERENCES `hrms_ce_designations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Copy position permissions to each job role under that position
INSERT INTO `hrms_ce_designation_permissions` (`id`, `designationId`, `permission`, `scope`)
SELECT UUID(), d.`id`, jpp.`permission`, jpp.`scope`
FROM `hrms_ce_designations` AS d
INNER JOIN `hrms_ce_job_position_permissions` AS jpp ON jpp.`jobPositionId` = d.`jobPositionId`
WHERE d.`jobPositionId` IS NOT NULL;

-- Copy position permissions to department-level job roles (legacy orgs without positions)
INSERT INTO `hrms_ce_designation_permissions` (`id`, `designationId`, `permission`, `scope`)
SELECT UUID(), d.`id`, perm.`permission`, perm.`scope`
FROM `hrms_ce_designations` AS d
CROSS JOIN (
    SELECT 'people.read' AS permission, 'ORGANIZATION' AS scope
    UNION ALL SELECT 'structure.view', 'ORGANIZATION'
    UNION ALL SELECT 'leave.view', 'ORGANIZATION'
    UNION ALL SELECT 'leave.create', 'ORGANIZATION'
    UNION ALL SELECT 'leave.edit', 'ORGANIZATION'
    UNION ALL SELECT 'knowledge.view', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.view', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.create', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.edit', 'ORGANIZATION'
) AS perm
WHERE d.`jobPositionId` IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_designation_permissions` AS existing
    WHERE existing.`designationId` = d.`id`
  );

-- Drop position permission table
DROP TABLE `hrms_ce_job_position_permissions`;
