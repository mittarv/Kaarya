-- HRMS-20: document type and display title on employee documents
ALTER TABLE `hrms_ce_employee_documents`
  ADD COLUMN `documentType` VARCHAR(64) NOT NULL DEFAULT 'other',
  ADD COLUMN `title` VARCHAR(191) NOT NULL DEFAULT 'Document';
