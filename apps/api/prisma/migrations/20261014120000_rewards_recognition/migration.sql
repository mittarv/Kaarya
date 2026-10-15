-- CreateTable
CREATE TABLE `hrms_ce_reward_cycles` (
    `id` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `periodYear` INTEGER NOT NULL,
    `periodMonth` INTEGER NOT NULL,
    `phase` VARCHAR(16) NOT NULL,
    `openKey` VARCHAR(48) NOT NULL,
    `nominationOpenedAt` DATETIME(3) NOT NULL,
    `nominationClosesAt` DATETIME(3) NOT NULL,
    `nominationClosedAt` DATETIME(3) NULL,
    `votingOpenedAt` DATETIME(3) NULL,
    `votingClosesAt` DATETIME(3) NULL,
    `votingClosedAt` DATETIME(3) NULL,
    `announcedAt` DATETIME(3) NULL,
    `announcedByMembershipId` VARCHAR(191) NULL,
    `endedWithoutWinners` BOOLEAN NOT NULL DEFAULT false,
    `createdByMembershipId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_reward_cycles_entity_phase_idx`(`entityId`, `phase`),
    UNIQUE INDEX `hrms_ce_reward_cycles_entity_period_key`(`entityId`, `periodYear`, `periodMonth`),
    UNIQUE INDEX `hrms_ce_reward_cycles_entity_open_key`(`entityId`, `openKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_reward_nominations` (
    `id` CHAR(36) NOT NULL,
    `cycleId` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `nomineeMembershipId` VARCHAR(191) NOT NULL,
    `nominatorMembershipId` VARCHAR(191) NOT NULL,
    `citation` TEXT NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `removedByMembershipId` VARCHAR(191) NULL,
    `removedAt` DATETIME(3) NULL,
    `removalReason` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_reward_nominations_cycle_status_idx`(`cycleId`, `status`),
    INDEX `hrms_ce_reward_nominations_nominator_idx`(`entityId`, `nominatorMembershipId`),
    INDEX `hrms_ce_reward_nominations_nominee_idx`(`entityId`, `nomineeMembershipId`),
    UNIQUE INDEX `hrms_ce_reward_nominations_pair_key`(`cycleId`, `nomineeMembershipId`, `nominatorMembershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_reward_group_citations` (
    `id` CHAR(36) NOT NULL,
    `cycleId` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `nomineeMembershipId` VARCHAR(191) NOT NULL,
    `text` TEXT NOT NULL,
    `updatedByMembershipId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_reward_group_citations_nominee_key`(`cycleId`, `nomineeMembershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_reward_votes` (
    `id` CHAR(36) NOT NULL,
    `cycleId` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `voterMembershipId` VARCHAR(191) NOT NULL,
    `nomineeMembershipId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(24) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_reward_votes_tally_idx`(`cycleId`, `category`, `nomineeMembershipId`),
    UNIQUE INDEX `hrms_ce_reward_votes_voter_key`(`cycleId`, `voterMembershipId`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_reward_winners` (
    `id` CHAR(36) NOT NULL,
    `cycleId` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `membershipId` VARCHAR(191) NOT NULL,
    `awardType` VARCHAR(24) NOT NULL,
    `voteCount` INTEGER NOT NULL,
    `finalCitation` TEXT NOT NULL,
    `announcedAt` DATETIME(3) NOT NULL,
    `announcedByMembershipId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_reward_winners_member_idx`(`entityId`, `membershipId`),
    UNIQUE INDEX `hrms_ce_reward_winners_award_key`(`cycleId`, `awardType`, `membershipId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_cycles` ADD CONSTRAINT `hrms_ce_reward_cycles_entityId_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_nominations` ADD CONSTRAINT `hrms_ce_reward_nominations_cycleId_fkey` FOREIGN KEY (`cycleId`) REFERENCES `hrms_ce_reward_cycles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_nominations` ADD CONSTRAINT `hrms_ce_reward_nominations_nomineeMembershipId_fkey` FOREIGN KEY (`nomineeMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_nominations` ADD CONSTRAINT `hrms_ce_reward_nominations_nominatorMembershipId_fkey` FOREIGN KEY (`nominatorMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_group_citations` ADD CONSTRAINT `hrms_ce_reward_group_citations_cycleId_fkey` FOREIGN KEY (`cycleId`) REFERENCES `hrms_ce_reward_cycles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_group_citations` ADD CONSTRAINT `hrms_ce_reward_group_citations_nomineeMembershipId_fkey` FOREIGN KEY (`nomineeMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_votes` ADD CONSTRAINT `hrms_ce_reward_votes_cycleId_fkey` FOREIGN KEY (`cycleId`) REFERENCES `hrms_ce_reward_cycles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_votes` ADD CONSTRAINT `hrms_ce_reward_votes_voterMembershipId_fkey` FOREIGN KEY (`voterMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_votes` ADD CONSTRAINT `hrms_ce_reward_votes_nomineeMembershipId_fkey` FOREIGN KEY (`nomineeMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_winners` ADD CONSTRAINT `hrms_ce_reward_winners_cycleId_fkey` FOREIGN KEY (`cycleId`) REFERENCES `hrms_ce_reward_cycles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_reward_winners` ADD CONSTRAINT `hrms_ce_reward_winners_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Enable Rewards & Recognition for existing organizations. Rows a superadmin already set are left alone.
INSERT INTO `hrms_ce_organization_modules` (`id`, `organizationId`, `moduleId`, `enabled`, `employeeAccess`, `createdAt`)
SELECT UUID(), o.`id`, 'rewards', true, true, CURRENT_TIMESTAMP(3)
FROM `hrms_ce_organizations` o
WHERE NOT EXISTS (
    SELECT 1 FROM `hrms_ce_organization_modules` m
    WHERE m.`organizationId` = o.`id` AND m.`moduleId` = 'rewards'
);
