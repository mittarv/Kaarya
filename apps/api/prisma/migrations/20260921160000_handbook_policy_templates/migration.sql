-- Organization-level handbook templates + entity attach/materialize.

CREATE TABLE `hrms_ce_handbook_policy_templates` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `titleKey` VARCHAR(220) NOT NULL,
    `category` VARCHAR(120) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `currentVersionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    UNIQUE INDEX `hrms_ce_handbook_tpl_title_key`(`titleKey`),
    INDEX `hrms_ce_handbook_tpl_status_idx`(`status`),
    INDEX `hrms_ce_handbook_tpl_deleted_idx`(`deletedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_handbook_policy_template_versions` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `versionLabel` VARCHAR(40) NOT NULL,
    `effectiveOn` DATE NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'draft',
    `requiresAcknowledgement` BOOLEAN NOT NULL DEFAULT false,
    `body` TEXT NULL,
    `externalUrl` VARCHAR(2000) NULL,
    `publishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_handbook_tpl_ver_label`(`templateId`, `versionLabel`),
    INDEX `hrms_ce_handbook_tpl_ver_tpl_idx`(`templateId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `hrms_ce_organization_handbook_policies` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `companyPolicyId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `hrms_ce_org_handbook_org_tpl_key`(`organizationId`, `templateId`),
    UNIQUE INDEX `hrms_ce_organization_handbook_policies_companyPolicyId_key`(`companyPolicyId`),
    INDEX `hrms_ce_org_handbook_org_idx`(`organizationId`),
    INDEX `hrms_ce_org_handbook_tpl_idx`(`templateId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `hrms_ce_company_policies`
  ADD COLUMN `sourceTemplateId` VARCHAR(191) NULL,
  ADD COLUMN `inheritanceMode` VARCHAR(32) NOT NULL DEFAULT 'entity_local';

CREATE INDEX `hrms_ce_policies_source_tpl_idx` ON `hrms_ce_company_policies`(`sourceTemplateId`);

ALTER TABLE `hrms_ce_handbook_policy_template_versions`
  ADD CONSTRAINT `hrms_ce_handbook_policy_template_versions_templateId_fkey`
  FOREIGN KEY (`templateId`) REFERENCES `hrms_ce_handbook_policy_templates`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_organization_handbook_policies`
  ADD CONSTRAINT `hrms_ce_organization_handbook_policies_organizationId_fkey`
  FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_organization_handbook_policies`
  ADD CONSTRAINT `hrms_ce_organization_handbook_policies_templateId_fkey`
  FOREIGN KEY (`templateId`) REFERENCES `hrms_ce_handbook_policy_templates`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `hrms_ce_organization_handbook_policies`
  ADD CONSTRAINT `hrms_ce_organization_handbook_policies_companyPolicyId_fkey`
  FOREIGN KEY (`companyPolicyId`) REFERENCES `hrms_ce_company_policies`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
