-- Repair: earlier migrations were recorded as applied but salaryGradeId
-- was never present on hrms_ce_designations in this database.

ALTER TABLE `hrms_ce_designations`
    ADD COLUMN `salaryGradeId` VARCHAR(191) NULL;

ALTER TABLE `hrms_ce_designations`
    ADD CONSTRAINT `hrms_ce_designations_salaryGradeId_fkey`
    FOREIGN KEY (`salaryGradeId`) REFERENCES `hrms_ce_salary_grades`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;