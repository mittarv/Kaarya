-- Remove "absent" rows the day engine wrote for days that have not happened yet
-- (e.g. after leave on those days was withdrawn). Rows with punches, manual
-- status, regularizations or corrections are left alone.
DELETE r FROM `hrms_ce_attendance_records` r
WHERE r.`status` = 'absent'
  AND r.`workDate` > CURRENT_DATE
  AND r.`checkIn` IS NULL
  AND r.`locked` = false
  AND (r.`statusSource` IS NULL OR r.`statusSource` = 'engine')
  AND NOT EXISTS (SELECT 1 FROM `hrms_ce_attendance_segments` s WHERE s.`attendanceRecordId` = r.`id`)
  AND NOT EXISTS (SELECT 1 FROM `hrms_ce_attendance_regularizations` g WHERE g.`attendanceRecordId` = r.`id`)
  AND NOT EXISTS (SELECT 1 FROM `hrms_ce_attendance_corrections` c WHERE c.`attendanceRecordId` = r.`id`);
