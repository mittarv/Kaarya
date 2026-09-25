-- Rename salary-structure tenant FK to entityId (product: entity workspace).
-- Only CTC tables; rest of platform keeps organizationId.

ALTER TABLE `hrms_ce_salary_components` DROP FOREIGN KEY `hrms_ce_salary_components_organizationId_fkey`;
ALTER TABLE `hrms_ce_salary_templates` DROP FOREIGN KEY `hrms_ce_salary_templates_organizationId_fkey`;
ALTER TABLE `hrms_ce_employee_compensations` DROP FOREIGN KEY `hrms_ce_employee_compensations_organizationId_fkey`;

DROP INDEX `hrms_ce_salary_components_organizationId_nameKey_key` ON `hrms_ce_salary_components`;
DROP INDEX `hrms_ce_salary_components_organizationId_status_sortOrder_idx` ON `hrms_ce_salary_components`;
DROP INDEX `hrms_ce_salary_components_organizationId_componentType_idx` ON `hrms_ce_salary_components`;
DROP INDEX `hrms_ce_salary_templates_organizationId_nameKey_key` ON `hrms_ce_salary_templates`;
DROP INDEX `hrms_ce_salary_templates_organizationId_status_idx` ON `hrms_ce_salary_templates`;
DROP INDEX `emp_comp_org_member_from_idx` ON `hrms_ce_employee_compensations`;
DROP INDEX `hrms_ce_employee_compensations_organizationId_status_idx` ON `hrms_ce_employee_compensations`;

ALTER TABLE `hrms_ce_salary_components` CHANGE `organizationId` `entityId` VARCHAR(191) NOT NULL;
ALTER TABLE `hrms_ce_salary_templates` CHANGE `organizationId` `entityId` VARCHAR(191) NOT NULL;
ALTER TABLE `hrms_ce_employee_compensations` CHANGE `organizationId` `entityId` VARCHAR(191) NOT NULL;

CREATE UNIQUE INDEX `hrms_ce_salary_components_entityId_nameKey_key` ON `hrms_ce_salary_components`(`entityId`, `nameKey`);
CREATE INDEX `hrms_ce_salary_components_entityId_status_sortOrder_idx` ON `hrms_ce_salary_components`(`entityId`, `status`, `sortOrder`);
CREATE INDEX `hrms_ce_salary_components_entityId_componentType_idx` ON `hrms_ce_salary_components`(`entityId`, `componentType`);
CREATE UNIQUE INDEX `hrms_ce_salary_templates_entityId_nameKey_key` ON `hrms_ce_salary_templates`(`entityId`, `nameKey`);
CREATE INDEX `hrms_ce_salary_templates_entityId_status_idx` ON `hrms_ce_salary_templates`(`entityId`, `status`);
CREATE INDEX `emp_comp_entity_member_from_idx` ON `hrms_ce_employee_compensations`(`entityId`, `membershipId`, `effectiveFrom`);
CREATE INDEX `hrms_ce_employee_compensations_entityId_status_idx` ON `hrms_ce_employee_compensations`(`entityId`, `status`);

ALTER TABLE `hrms_ce_salary_components` ADD CONSTRAINT `hrms_ce_salary_components_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_salary_templates` ADD CONSTRAINT `hrms_ce_salary_templates_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `hrms_ce_employee_compensations` ADD CONSTRAINT `hrms_ce_employee_compensations_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
