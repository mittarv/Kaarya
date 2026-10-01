-- Job titles that still have only the seeded default set should not
-- include Operations (leave, attendance, policies, announcements).
DELETE FROM `hrms_ce_designation_permissions`
WHERE `permission` IN (
  'leave.view',
  'leave.create',
  'leave.edit',
  'knowledge.view',
  'announcements.view',
  'attendance.view',
  'attendance.create',
  'attendance.edit'
)
AND `designationId` IN (
  SELECT `designationId` FROM (
    SELECT `designationId`
    FROM `hrms_ce_designation_permissions`
    GROUP BY `designationId`
    HAVING SUM(
      `permission` NOT IN (
        'people.read',
        'structure.view',
        'leave.view',
        'leave.create',
        'leave.edit',
        'knowledge.view',
        'announcements.view',
        'attendance.view',
        'attendance.create',
        'attendance.edit'
      )
    ) = 0
  ) AS `untouched_defaults`
);
