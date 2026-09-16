-- HRMS-62: Cost Center & Revenue Center configuration and effective-dated assignments

CREATE TABLE `hrms_ce_cost_centers` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `nameKey` VARCHAR(191) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `codeKey` VARCHAR(64) NOT NULL,
  `ownerMembershipId` VARCHAR(191) NULL,
  `budgetAmount` INT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `createdByUserId` VARCHAR(191) NULL,
  `updatedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `hrms_ce_cost_centers_organizationId_nameKey_key`(`organizationId`, `nameKey`),
  UNIQUE INDEX `hrms_ce_cost_centers_organizationId_codeKey_key`(`organizationId`, `codeKey`),
  INDEX `hrms_ce_cost_centers_organizationId_status_idx`(`organizationId`, `status`),
  INDEX `hrms_ce_cost_centers_ownerMembershipId_idx`(`ownerMembershipId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_revenue_centers` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `nameKey` VARCHAR(191) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `codeKey` VARCHAR(64) NOT NULL,
  `ownerMembershipId` VARCHAR(191) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `createdByUserId` VARCHAR(191) NULL,
  `updatedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `hrms_ce_revenue_centers_organizationId_nameKey_key`(`organizationId`, `nameKey`),
  UNIQUE INDEX `hrms_ce_revenue_centers_organizationId_codeKey_key`(`organizationId`, `codeKey`),
  INDEX `hrms_ce_revenue_centers_organizationId_status_idx`(`organizationId`, `status`),
  INDEX `hrms_ce_revenue_centers_ownerMembershipId_idx`(`ownerMembershipId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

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

  INDEX `hrms_ce_membership_cost_center_assignments_organizationId_costCenterId_idx`(`organizationId`, `costCenterId`),
  INDEX `hrms_ce_membership_cost_center_assignments_membershipId_effectiveFrom_idx`(`membershipId`, `effectiveFrom`),
  INDEX `hrms_ce_membership_cost_center_assignments_membershipId_effectiveTo_idx`(`membershipId`, `effectiveTo`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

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

  INDEX `hrms_ce_membership_revenue_center_assignments_organizationId_revenueCenterId_idx`(`organizationId`, `revenueCenterId`),
  INDEX `hrms_ce_membership_revenue_center_assignments_membershipId_effectiveFrom_idx`(`membershipId`, `effectiveFrom`),
  INDEX `hrms_ce_membership_revenue_center_assignments_membershipId_effectiveTo_idx`(`membershipId`, `effectiveTo`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_cost_centers`
  ADD CONSTRAINT `hrms_ce_cost_centers_organizationId_fkey`
    FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_cost_centers_ownerMembershipId_fkey`
    FOREIGN KEY (`ownerMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_revenue_centers`
  ADD CONSTRAINT `hrms_ce_revenue_centers_organizationId_fkey`
    FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_revenue_centers_ownerMembershipId_fkey`
    FOREIGN KEY (`ownerMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_membership_cost_center_assignments`
  ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_membershipId_fkey`
    FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_membership_cost_center_assignments_costCenterId_fkey`
    FOREIGN KEY (`costCenterId`) REFERENCES `hrms_ce_cost_centers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_membership_revenue_center_assignments`
  ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_membershipId_fkey`
    FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `hrms_ce_membership_revenue_center_assignments_revenueCenterId_fkey`
    FOREIGN KEY (`revenueCenterId`) REFERENCES `hrms_ce_revenue_centers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
