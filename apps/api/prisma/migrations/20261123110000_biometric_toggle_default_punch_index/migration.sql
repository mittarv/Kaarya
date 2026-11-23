-- Default pairing to toggle for new orgs, and move existing default-device rows onto toggle.
ALTER TABLE `hrms_ce_biometric_settings`
  MODIFY `pairingMode` VARCHAR(32) NOT NULL DEFAULT 'toggle';

UPDATE `hrms_ce_biometric_settings`
SET `pairingMode` = 'toggle',
    `updatedAt` = CURRENT_TIMESTAMP(3)
WHERE `pairingMode` = 'device';

-- Support last-punch aggregation / history filters by machine user id.
CREATE INDEX `hrms_ce_biometric_punches_org_user_punch_idx`
  ON `hrms_ce_biometric_punches`(`organizationId`, `deviceUserId`, `punchedAt`);
