-- HRMS-90: in-app notifications and the email outbox that delivers them.

-- CreateTable
CREATE TABLE `hrms_ce_notifications` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `recipientMembershipId` VARCHAR(191) NOT NULL,
    `actorMembershipId` VARCHAR(191) NULL,
    `type` VARCHAR(64) NOT NULL,
    `reason` VARCHAR(32) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `body` VARCHAR(1000) NULL,
    `entityType` VARCHAR(64) NULL,
    `entityId` VARCHAR(191) NULL,
    `linkPath` VARCHAR(500) NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hrms_ce_notifications_inbox_idx`(`organizationId`, `recipientMembershipId`, `readAt`, `createdAt`),
    INDEX `hrms_ce_notifications_entity_idx`(`organizationId`, `entityType`, `entityId`),
    INDEX `hrms_ce_notifications_recipient_idx`(`recipientMembershipId`),
    INDEX `hrms_ce_notifications_actor_idx`(`actorMembershipId`),
    UNIQUE INDEX `hrms_ce_notifications_dedupe_key`(`dedupeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `hrms_ce_notification_emails` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `notificationId` VARCHAR(191) NULL,
    `toEmail` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `vars` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `claimToken` VARCHAR(64) NULL,
    `lockedUntil` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `sentAt` DATETIME(3) NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `hrms_ce_notification_emails_due_idx`(`status`, `nextAttemptAt`),
    INDEX `hrms_ce_notification_emails_claim_idx`(`claimToken`),
    INDEX `hrms_ce_notification_emails_org_idx`(`organizationId`),
    INDEX `hrms_ce_notification_emails_notif_idx`(`notificationId`),
    UNIQUE INDEX `hrms_ce_notification_emails_dedupe_key`(`dedupeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `hrms_ce_notifications` ADD CONSTRAINT `hrms_ce_notifications_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_notifications` ADD CONSTRAINT `hrms_ce_notifications_recipientMembershipId_fkey` FOREIGN KEY (`recipientMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_notifications` ADD CONSTRAINT `hrms_ce_notifications_actorMembershipId_fkey` FOREIGN KEY (`actorMembershipId`) REFERENCES `hrms_ce_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_notification_emails` ADD CONSTRAINT `hrms_ce_notification_emails_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hrms_ce_notification_emails` ADD CONSTRAINT `hrms_ce_notification_emails_notificationId_fkey` FOREIGN KEY (`notificationId`) REFERENCES `hrms_ce_notifications`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
