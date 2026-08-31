-- AlterTable
ALTER TABLE `hrms_ce_organizations`
    ADD COLUMN `auditRetentionYears` INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `hrms_ce_audit_logs`
    ADD COLUMN `actorType` VARCHAR(191) NOT NULL DEFAULT 'USER',
    ADD COLUMN `module` VARCHAR(191) NOT NULL DEFAULT 'operations',
    ADD COLUMN `feature` VARCHAR(191) NOT NULL DEFAULT 'general',
    ADD COLUMN `description` TEXT NULL,
    ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'SUCCESS',
    ADD COLUMN `source` VARCHAR(191) NOT NULL DEFAULT 'WEB',
    ADD COLUMN `metadata` JSON NULL;

-- CreateIndex
CREATE INDEX `hrms_ce_audit_logs_organizationId_module_feature_idx`
    ON `hrms_ce_audit_logs`(`organizationId`, `module`, `feature`);

-- CreateIndex
CREATE INDEX `hrms_ce_audit_logs_organizationId_action_idx`
    ON `hrms_ce_audit_logs`(`organizationId`, `action`);

-- CreateIndex
CREATE INDEX `hrms_ce_audit_logs_organizationId_actorUserId_idx`
    ON `hrms_ce_audit_logs`(`organizationId`, `actorUserId`);

-- Grant new audit permissions to existing Super Admin and HR roles (create-only seeding does not top up).
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, p.`permission`, 'ORGANIZATION'
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'audit.view' AS `permission`
    UNION ALL SELECT 'audit.export'
    UNION ALL SELECT 'audit.manage'
) p
WHERE r.`slug` = 'org_admin'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = p.`permission`
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, p.`permission`, 'ORGANIZATION'
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'audit.view' AS `permission`
    UNION ALL SELECT 'audit.export'
) p
WHERE r.`slug` = 'hr'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = p.`permission`
  );
