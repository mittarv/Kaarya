-- Add Structure · View permission for roles and job positions that can already edit structure.

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), rp.`roleId`, 'structure.view', 'ORGANIZATION'
FROM `hrms_ce_org_role_permissions` AS rp
WHERE rp.`permission` = 'structure.manage'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = rp.`roleId` AND existing.`permission` = 'structure.view'
  );

INSERT INTO `hrms_ce_job_position_permissions` (`id`, `jobPositionId`, `permission`, `scope`)
SELECT UUID(), jp.`jobPositionId`, 'structure.view', 'ORGANIZATION'
FROM `hrms_ce_job_position_permissions` AS jp
WHERE jp.`permission` = 'structure.manage'
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_job_position_permissions` AS existing
    WHERE existing.`jobPositionId` = jp.`jobPositionId`
      AND existing.`permission` = 'structure.view'
  );

INSERT INTO `hrms_ce_job_position_permissions` (`id`, `jobPositionId`, `permission`, `scope`)
SELECT UUID(), p.`id`, 'structure.view', 'ORGANIZATION'
FROM `hrms_ce_job_positions` AS p
WHERE NOT EXISTS (
    SELECT 1 FROM `hrms_ce_job_position_permissions` AS existing
    WHERE existing.`jobPositionId` = p.`id`
      AND existing.`permission` IN ('structure.view', 'structure.manage')
  );
