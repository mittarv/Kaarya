-- Keep assigned job roles from disappearing off employees when a role is removed.

ALTER TABLE `hrms_ce_memberships`
    DROP FOREIGN KEY `hrms_ce_memberships_designationId_fkey`;

ALTER TABLE `hrms_ce_memberships`
    ADD CONSTRAINT `hrms_ce_memberships_designationId_fkey`
    FOREIGN KEY (`designationId`) REFERENCES `hrms_ce_designations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
