-- AlterTable memberships
ALTER TABLE `hrms_ce_memberships`
    ADD COLUMN `employeeNumber` VARCHAR(191) NULL,
    ADD COLUMN `departmentId` VARCHAR(191) NULL,
    ADD COLUMN `designationId` VARCHAR(191) NULL,
    ADD COLUMN `salaryGradeId` VARCHAR(191) NULL,
    ADD COLUMN `employmentType` VARCHAR(191) NULL,
    ADD COLUMN `employmentStatus` VARCHAR(191) NOT NULL DEFAULT 'active',
    ADD COLUMN `joinedOn` DATE NULL,
    ADD COLUMN `workLocation` VARCHAR(191) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- CreateTable
CREATE TABLE `hrms_ce_org_roles` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `isSystem` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_org_roles_organizationId_slug_key`(`organizationId`, `slug`),
    INDEX `hrms_ce_org_roles_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_org_role_permissions` (
    `id` VARCHAR(191) NOT NULL,
    `roleId` VARCHAR(191) NOT NULL,
    `permission` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `hrms_ce_org_role_permissions_roleId_permission_key`(`roleId`, `permission`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_employee_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `dateOfBirth` DATE NULL,
    `gender` VARCHAR(191) NULL,
    `nationality` VARCHAR(191) NULL,
    `maritalStatus` VARCHAR(191) NULL,
    `personalEmail` VARCHAR(191) NULL,
    `bloodGroup` VARCHAR(191) NULL,
    `emergencyContactName` VARCHAR(191) NULL,
    `emergencyContactPhone` VARCHAR(191) NULL,
    `emergencyContactRelation` VARCHAR(191) NULL,
    `addressLine1` VARCHAR(191) NULL,
    `addressLine2` VARCHAR(191) NULL,
    `city` VARCHAR(191) NULL,
    `state` VARCHAR(191) NULL,
    `postalCode` VARCHAR(191) NULL,
    `country` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_employee_profiles_membershipId_key`(`membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_membership_modules` (
    `id` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `allowed` BOOLEAN NOT NULL,

    UNIQUE INDEX `hrms_ce_membership_modules_membershipId_moduleId_key`(`membershipId`, `moduleId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `hrms_ce_org_roles` (`id`, `organizationId`, `slug`, `name`, `description`, `isSystem`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, 'org_admin', 'Admin', 'Full access — the organization owner / CEO.', true, NOW(3), NOW(3) FROM `hrms_ce_organizations`;

INSERT INTO `hrms_ce_org_roles` (`id`, `organizationId`, `slug`, `name`, `description`, `isSystem`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, 'hr', 'HR', 'Onboard people, edit profiles, assign departments, and grant employee tools.', true, NOW(3), NOW(3) FROM `hrms_ce_organizations`;

INSERT INTO `hrms_ce_org_roles` (`id`, `organizationId`, `slug`, `name`, `description`, `isSystem`, `createdAt`, `updatedAt`)
SELECT UUID(), `id`, 'employee', 'Employee', 'Uses the tools granted to them. Cannot onboard others.', true, NOW(3), NOW(3) FROM `hrms_ce_organizations`;

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`)
SELECT UUID(), r.`id`, p.`permission`
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'company.manage' AS `permission`
    UNION ALL SELECT 'tools.manage'
    UNION ALL SELECT 'structure.manage'
    UNION ALL SELECT 'people.read'
    UNION ALL SELECT 'people.invite'
    UNION ALL SELECT 'people.edit'
    UNION ALL SELECT 'people.tools'
    UNION ALL SELECT 'roles.manage'
) p
WHERE r.`slug` = 'org_admin';

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`)
SELECT UUID(), r.`id`, p.`permission`
FROM `hrms_ce_org_roles` r
JOIN (
    SELECT 'people.read' AS `permission`
    UNION ALL SELECT 'people.invite'
    UNION ALL SELECT 'people.edit'
    UNION ALL SELECT 'people.tools'
    UNION ALL SELECT 'structure.manage'
) p
WHERE r.`slug` = 'hr';

INSERT INTO `hrms_ce_employee_profiles` (`id`, `membershipId`, `updatedAt`)
SELECT UUID(), m.`id`, NOW(3) FROM `hrms_ce_memberships` m;

UPDATE `hrms_ce_memberships` m
JOIN (
    SELECT
        `id`,
        CONCAT('EMP-', LPAD(ROW_NUMBER() OVER (PARTITION BY `organizationId` ORDER BY `createdAt`), 4, '0')) AS `nextNumber`
    FROM `hrms_ce_memberships`
) numbered ON numbered.`id` = m.`id`
SET m.`employeeNumber` = numbered.`nextNumber`;

CREATE UNIQUE INDEX `hrms_ce_memberships_organizationId_employeeNumber_key` ON `hrms_ce_memberships`(`organizationId`, `employeeNumber`);

ALTER TABLE `hrms_ce_org_roles`
    ADD CONSTRAINT `hrms_ce_org_roles_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_org_role_permissions`
    ADD CONSTRAINT `hrms_ce_org_role_permissions_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `hrms_ce_org_roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_employee_profiles`
    ADD CONSTRAINT `hrms_ce_employee_profiles_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_membership_modules`
    ADD CONSTRAINT `hrms_ce_membership_modules_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_memberships`
    ADD CONSTRAINT `hrms_ce_memberships_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `hrms_ce_departments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `hrms_ce_memberships_designationId_fkey` FOREIGN KEY (`designationId`) REFERENCES `hrms_ce_designations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT `hrms_ce_memberships_salaryGradeId_fkey` FOREIGN KEY (`salaryGradeId`) REFERENCES `hrms_ce_salary_grades`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
