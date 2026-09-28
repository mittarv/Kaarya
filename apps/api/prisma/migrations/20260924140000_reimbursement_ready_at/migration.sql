-- Track when a claim became ready for payroll pull (HRMS-45 cutoff axis).
ALTER TABLE `hrms_ce_reimbursement_claims` ADD COLUMN `readyForPayoutAt` DATETIME(3) NULL;

UPDATE `hrms_ce_reimbursement_claims`
SET `readyForPayoutAt` = COALESCE(`submittedAt`, `createdAt`)
WHERE `status` IN ('ready_for_payout', 'queued_for_payroll', 'paid', 'payment_failed')
  AND `readyForPayoutAt` IS NULL;
