-- Grant finance people read/edit so they can assign employees to legal entities (HRMS-50 review).
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'people.read', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'people.read'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'people.edit', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'people.edit'
  );
