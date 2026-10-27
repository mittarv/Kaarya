CREATE TABLE `hrms_ce_reward_award_categories` (
    `id` CHAR(36) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(24) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(240) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `hrms_ce_reward_award_categories_entity_key`(`entityId`, `key`),
    UNIQUE INDEX `hrms_ce_reward_award_categories_entity_name`(`entityId`, `name`),
    PRIMARY KEY (`id`),
    CONSTRAINT `hrms_ce_reward_award_categories_entity_fkey` FOREIGN KEY (`entityId`) REFERENCES `hrms_ce_organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
