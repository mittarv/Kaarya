-- Worked time is the sum of check-in/check-out segments, so breaks stay out of the total.

CREATE TABLE `hrms_ce_attendance_segments` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `attendanceRecordId` VARCHAR(191) NOT NULL,
    `checkIn` DATETIME(3) NOT NULL,
    `checkOut` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_attendance_segments_record_idx`(`attendanceRecordId`, `checkIn`),
    INDEX `hrms_ce_attendance_segments_org_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_attendance_segments`
  ADD CONSTRAINT `hrms_ce_attendance_segments_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_attendance_segments`
  ADD CONSTRAINT `hrms_ce_attendance_segments_attendanceRecordId_fkey`
  FOREIGN KEY (`attendanceRecordId`) REFERENCES `hrms_ce_attendance_records`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing days are a single session. Keep that pair so hours do not change until a new cycle is punched.
INSERT INTO `hrms_ce_attendance_segments` (
    `id`,
    `organizationId`,
    `attendanceRecordId`,
    `checkIn`,
    `checkOut`,
    `createdAt`,
    `updatedAt`
)
SELECT
    UUID(),
    `organizationId`,
    `id`,
    `checkIn`,
    `checkOut`,
    CURRENT_TIMESTAMP(3),
    CURRENT_TIMESTAMP(3)
FROM `hrms_ce_attendance_records`
WHERE `checkIn` IS NOT NULL;
