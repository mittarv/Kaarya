-- Lines saved before components had a pay frequency defaulted to monthly.
-- Take the frequency now set on each line's component, so a yearly bonus on
-- an existing CTC is no longer counted in the monthly figures.
UPDATE `hrms_ce_employee_compensation_lines` AS l
JOIN `hrms_ce_salary_components` AS c ON c.`id` = l.`componentId`
SET l.`payFrequency` = c.`payFrequency`
WHERE l.`payFrequency` = 'monthly' AND c.`payFrequency` <> 'monthly';
