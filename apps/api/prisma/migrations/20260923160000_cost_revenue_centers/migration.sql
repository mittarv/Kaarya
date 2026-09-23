-- CreateTable
CREATE TABLE `hrms_ce_cost_centers` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `ownerMembershipId` VARCHAR(191) NULL,
    `budgetAmount` VARCHAR(32) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_cost_centers_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_cost_centers_ownerMembershipId_idx`(`ownerMembershipId`),
    UNIQUE INDEX `hrms_ce_cost_centers_organizationId_codeKey_key`(`organizationId`, `codeKey`),
    UNIQUE INDEX `hrms_ce_cost_centers_organizationId_nameKey_key`(`organizationId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_revenue_centers` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `ownerMembershipId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_revenue_centers_organizationId_idx`(`organizationId`),
    INDEX `hrms_ce_revenue_centers_ownerMembershipId_idx`(`ownerMembershipId`),
    UNIQUE INDEX `hrms_ce_revenue_centers_organizationId_codeKey_key`(`organizationId`, `codeKey`),
    UNIQUE INDEX `hrms_ce_revenue_centers_organizationId_nameKey_key`(`organizationId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_membership_cost_center_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `costCenterId` VARCHAR(191) NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `effectiveTo` DATE NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_membership_cost_center_assignments_organizationId_membershipId_effectiveFrom_idx`(`organizationId`, `membershipId`, `effectiveFrom`),
    INDEX `hrms_ce_membership_cost_center_assignments_costCenterId_effectiveTo_idx`(`costCenterId`, `effectiveTo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_membership_revenue_center_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `revenueCenterId` VARCHAR(191) NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `effectiveTo` DATE NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_membership_revenue_center_assignments_organizationId_membershipId_effectiveFrom_idx`(`organizationId`, `membershipId`, `effectiveFrom`),
    INDEX `hrms_ce_membership_revenue_center_assignments_revenueCenterId_effectiveTo_idx`(`revenueCenterId`, `effectiveTo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_cost_centers` ADD CONSTRAINT `hrms_ce_cost_centers_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_cost_centers` ADD CONSTRAINT `hrms_ce_cost_centers_ownerMembershipId_fkey` FOREIGN KEY (`ownerMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_revenue_centers` ADD CONSTRAINT `hrms_ce_revenue_centers_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_revenue_centers` ADD CONSTRAINT `hrms_ce_revenue_centers_ownerMembershipId_fkey` FOREIGN KEY (`ownerMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_cost_center_assignments` ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_cost_center_assignments` ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_cost_center_assignments` ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_costCenterId_fkey` FOREIGN KEY (`costCenterId`) REFERENCES `hrms_ce_cost_centers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_cost_center_assignments` ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_revenue_center_assignments` ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_revenue_center_assignments` ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_revenue_center_assignments` ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_revenueCenterId_fkey` FOREIGN KEY (`revenueCenterId`) REFERENCES `hrms_ce_revenue_centers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_membership_revenue_center_assignments` ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `hrms_ce_users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed org role permissions for cost & revenue centers
INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'cost_center.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'cost_center.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'revenue_center.manage', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'revenue_center.manage'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'centers.assign', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'hr')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'centers.assign'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'cost_center.reports', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'cost_center.reports'
  );

INSERT INTO `hrms_ce_org_role_permissions` (`id`, `roleId`, `permission`, `scope`)
SELECT UUID(), r.`id`, 'revenue_center.reports', 'ORGANIZATION'
FROM `hrms_ce_org_roles` AS r
WHERE r.`slug` IN ('org_admin', 'finance')
  AND NOT EXISTS (
    SELECT 1 FROM `hrms_ce_org_role_permissions` AS existing
    WHERE existing.`roleId` = r.`id` AND existing.`permission` = 'revenue_center.reports'
  );
