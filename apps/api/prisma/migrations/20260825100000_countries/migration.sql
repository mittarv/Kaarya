-- Country catalog for company profile pickers (currency + timezones synced by country).
CREATE TABLE `hrms_ce_countries` (
    `id` VARCHAR(191) NOT NULL,
    `code` CHAR(2) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `currencyCode` CHAR(3) NOT NULL,
    `defaultTimezone` VARCHAR(64) NOT NULL,
    `timezones` JSON NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `hrms_ce_countries_code_key`(`code`),
    INDEX `hrms_ce_countries_sortOrder_name_idx`(`sortOrder`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
