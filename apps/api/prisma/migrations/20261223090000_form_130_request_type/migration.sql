-- Form 16 is now Form 130. Each entity holds its own copy of the default request
-- type, matched by name, so rename it or a second one would be created beside it.
UPDATE `hrms_ce_employee_request_types`
SET `name` = REPLACE(`name`, 'Form 16', 'Form 130'),
    `description` = REPLACE(`description`, 'Form 16', 'Form 130')
WHERE `name` = 'Form 16 request';
