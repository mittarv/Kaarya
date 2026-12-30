ALTER TABLE `hrms_ce_reimbursement_claims`
  ADD COLUMN `billablesPayoutKey` VARCHAR(73) NULL,
  ADD UNIQUE INDEX `hrms_ce_reimb_claim_billables_payout_key` (`billablesPayoutKey`);
