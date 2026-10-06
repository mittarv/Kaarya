-- AlterTable
ALTER TABLE `hrms_ce_memberships` ADD COLUMN `shiftTypeId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `hrms_ce_memberships_shiftTypeId_idx` ON `hrms_ce_memberships`(`shiftTypeId`);

-- AddForeignKey
ALTER TABLE `hrms_ce_memberships` ADD CONSTRAINT `hrms_ce_memberships_shiftTypeId_fkey` FOREIGN KEY (`shiftTypeId`) REFERENCES `hrms_ce_shift_types`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
