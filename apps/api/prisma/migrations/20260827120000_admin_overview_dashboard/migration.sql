-- Grant Admin Overview to existing system roles (seed only applies on role create).
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'dashboard.view', 'ORGANIZATION'
FROM `hrms_ce_org_roles` r
WHERE r.`slug` IN ('org_admin', 'hr')
  AND NOT EXISTS (
    SELECT 1
    FROM `hrms_ce_org_role_permissions` p
    WHERE p.`roleId` = r.`id` AND p.`permission` = 'dashboard.view'
  );
