-- Organization Superadmin can start offboarding from inside an entity without a
-- membership row there, so the initiator is optional. The audit log keeps the actor.
ALTER TABLE `hrms_ce_exit_cases` MODIFY `initiatedByMembershipId` VARCHAR(191) NULL;
