UPDATE `hrms_ce_company_policies`
SET `category` = 'Company Policies'
WHERE LOWER(TRIM(`category`)) = 'comapny policies';
