-- AlterTable
ALTER TABLE `hrms_ce_memberships`
    ADD COLUMN `jobPositionId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `hrms_ce_job_position_permissions` (
    `id` VARCHAR(191) NOT NULL,
    `jobPositionId` VARCHAR(191) NOT NULL,
    `permission` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'ORGANIZATION',

    UNIQUE INDEX `hrms_ce_job_position_permissions_jobPositionId_permission_key`(`jobPositionId`, `permission`),
    INDEX `hrms_ce_job_position_permissions_jobPositionId_idx`(`jobPositionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_memberships` ADD CONSTRAINT `hrms_ce_memberships_jobPositionId_fkey` FOREIGN KEY (`jobPositionId`) REFERENCES `hrms_ce_job_positions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_job_position_permissions` ADD CONSTRAINT `hrms_ce_job_position_permissions_jobPositionId_fkey` FOREIGN KEY (`jobPositionId`) REFERENCES `hrms_ce_job_positions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX `hrms_ce_memberships_jobPositionId_idx` ON `hrms_ce_memberships`(`jobPositionId`);

-- Backfill job position from designation
UPDATE `hrms_ce_memberships` AS m
INNER JOIN `hrms_ce_designations` AS d ON m.`designationId` = d.`id`
SET m.`jobPositionId` = d.`jobPositionId`
WHERE m.`jobPositionId` IS NULL AND d.`jobPositionId` IS NOT NULL;

-- Legacy employee login role → member (permissions now come from job position)
UPDATE `hrms_ce_memberships` SET `roleSlug` = 'member' WHERE `roleSlug` = 'employee';
UPDATE `hrms_ce_invites` SET `roleSlug` = 'member' WHERE `roleSlug` = 'employee';

-- Seed default team-member permissions on existing job positions
INSERT INTO `hrms_ce_job_position_permissions` (`id`, `jobPositionId`, `permission`, `scope`)
SELECT UUID(), p.`id`, perm.`permission`, perm.`scope`
FROM `hrms_ce_job_positions` AS p
CROSS JOIN (
    SELECT 'people.read' AS permission, 'ORGANIZATION' AS scope
    UNION ALL SELECT 'leave.view', 'ORGANIZATION'
    UNION ALL SELECT 'leave.create', 'ORGANIZATION'
    UNION ALL SELECT 'leave.edit', 'ORGANIZATION'
    UNION ALL SELECT 'knowledge.view', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.view', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.create', 'ORGANIZATION'
    UNION ALL SELECT 'attendance.edit', 'ORGANIZATION'
) AS perm
WHERE NOT EXISTS (
    SELECT 1 FROM `hrms_ce_job_position_permissions` AS existing
    WHERE existing.`jobPositionId` = p.`id`
);
