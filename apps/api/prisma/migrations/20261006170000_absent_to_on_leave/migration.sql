-- Attendance has no "absent" status any more: a working day without a check-in is
-- recorded as on leave (with no leave request behind it). Relabel existing rows.
-- A row with punches but a manual "absent" status is treated as present.
UPDATE `hrms_ce_attendance_records`
SET `status` = 'on_leave'
WHERE `status` = 'absent' AND `checkIn` IS NULL;

UPDATE `hrms_ce_attendance_records`
SET `status` = 'present'
WHERE `status` = 'absent' AND `checkIn` IS NOT NULL;
