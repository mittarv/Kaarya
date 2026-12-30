-- Claims queued for payroll were indexed as pending. They are approved and waiting for payout.
UPDATE `hrms_ce_request_indexes`
SET `commonStatus` = 'approved', `updatedAt` = UTC_TIMESTAMP(3)
WHERE `sourceType` = 'reimbursement'
  AND `nativeStatus` = 'queued_for_payroll'
  AND `commonStatus` = 'pending';
