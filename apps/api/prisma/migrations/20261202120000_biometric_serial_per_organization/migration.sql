ALTER TABLE `hrms_ce_biometric_devices`
  DROP INDEX `hrms_ce_biometric_devices_serialNumber_key`,
  ADD UNIQUE INDEX `hrms_ce_biometric_devices_org_serial_key`(`organizationId`, `serialNumber`);
