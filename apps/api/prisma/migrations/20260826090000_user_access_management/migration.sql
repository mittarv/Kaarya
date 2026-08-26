-- AlterTable
ALTER TABLE `hrms_ce_org_role_permissions`
    ADD COLUMN `scope` VARCHAR(191) NOT NULL DEFAULT 'ORGANIZATION';

UPDATE `hrms_ce_org_roles`
SET `name` = 'Super Admin',
    `description` = 'Organization owner. Can configure access and every enabled module.'
WHERE `slug` = 'org_admin';

UPDATE `hrms_ce_org_roles`
SET `name` = 'HR Admin',
    `description` = 'Onboard people, manage structure, and operate leave for the organization.'
WHERE `slug` = 'hr';

UPDATE `hrms_ce_org_roles`
SET `name` = 'Employee',
    `description` = 'Uses My Space and the tools granted to them.'
WHERE `slug` = 'employee';

INSERT INTO `hrms_ce_org_roles` (`id`, `organizationId`, `slug`, `name`, `description`, `isSystem`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, 'finance', 'Finance Admin', 'Payroll and company financial records.', true, NOW(3), NOW(3)
FROM `hrms_ce_organizations`
WHERE `id` NOT IN (
    SELECT `organizationId` FROM `hrms_ce_org_roles` WHERE `slug` = 'finance'
);

INSERT INTO `hrms_ce_org_roles` (`id`, `organizationId`, `slug`, `name`, `description`, `isSystem`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, 'manager', 'Manager / Team Lead', 'See people on the team and approve team leave.', true, NOW(3), NOW(3)
FROM `hrms_ce_organizations`
WHERE `id` NOT IN (
    SELECT `organizationId` FROM `hrms_ce_org_roles` WHERE `slug` = 'manager'
);

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, p.`permission`, 'ORGANIZATION'
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'company.read' AS `permission`
    UNION ALL SELECT 'payroll.view'
    UNION ALL SELECT 'payroll.create'
    UNION ALL SELECT 'payroll.edit'
    UNION ALL SELECT 'payroll.delete'
    UNION ALL SELECT 'payroll.export'
) p
WHERE r.`slug` = 'finance'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = p.`permission`
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, p.`permission`, p.`scope`
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'people.read' AS `permission`, 'ORGANIZATION' AS `scope`
    UNION ALL SELECT 'leave.view', 'TEAM'
    UNION ALL SELECT 'leave.approve', 'TEAM'
    UNION ALL SELECT 'attendance.view', 'TEAM'
) p
WHERE r.`slug` = 'manager'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = p.`permission`
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, p.`permission`, 'ORGANIZATION'
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'space.view' AS `permission`
    UNION ALL SELECT 'company.read'
    UNION ALL SELECT 'leave.view'
    UNION ALL SELECT 'leave.create'
    UNION ALL SELECT 'leave.edit'
    UNION ALL SELECT 'leave.delete'
    UNION ALL SELECT 'leave.approve'
    UNION ALL SELECT 'leave.export'
    UNION ALL SELECT 'knowledge.view'
    UNION ALL SELECT 'attendance.view'
    UNION ALL SELECT 'attendance.create'
    UNION ALL SELECT 'attendance.edit'
    UNION ALL SELECT 'attendance.delete'
    UNION ALL SELECT 'attendance.export'
    UNION ALL SELECT 'payroll.view'
    UNION ALL SELECT 'payroll.create'
    UNION ALL SELECT 'payroll.edit'
    UNION ALL SELECT 'payroll.delete'
    UNION ALL SELECT 'payroll.export'
) p
WHERE r.`slug` = 'org_admin'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = p.`permission`
  );
