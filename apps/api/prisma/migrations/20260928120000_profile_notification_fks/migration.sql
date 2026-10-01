ALTER TABLE `hrms_ce_profile_change_requests`
  ADD CONSTRAINT `hrms_ce_profile_change_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_profile_change_membershipId_fkey`
  FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_app_notifications`
  ADD INDEX `hrms_ce_app_notifications_org_idx`(`organizationId`),
  ADD CONSTRAINT `hrms_ce_app_notifications_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_app_notifications_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `hrms_ce_users`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
