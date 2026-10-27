-- Store rejection reason on employee documents
ALTER TABLE `hrms_ce_employee_documents`
  ADD COLUMN `rejectionReason` TEXT NULL;
