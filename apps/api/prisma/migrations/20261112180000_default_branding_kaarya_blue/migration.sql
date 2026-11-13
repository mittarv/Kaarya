-- Kaarya Blue is the default palette. Installs still on the old linen-navy seed from
-- 20260918120000_instance_branding (never changed by an admin) move to it; a palette an
-- admin picked is left as it is.
UPDATE `hrms_ce_instance_branding`
SET
  `colorScheme` = CAST('{"tokens":[{"key":"primary","label":"Primary","value":"#3f52ac","source":"picked"},{"key":"secondary","label":"Secondary","value":"#6574c0","source":"picked"},{"key":"accent","label":"Accent","value":"#2a3878","source":"picked"},{"key":"surface","label":"Surface","value":"#ffffff","source":"picked"}]}' AS JSON),
  `updatedAt` = CURRENT_TIMESTAMP(3)
WHERE `id` = 1
  AND `colorScheme` = CAST('{"tokens":[{"key":"primary","label":"Primary","value":"#033348","source":"picked"},{"key":"secondary","label":"Secondary","value":"#cc3366","source":"picked"},{"key":"accent","label":"Accent","value":"#12b9b4","source":"picked"},{"key":"surface","label":"Surface","value":"#f4eee6","source":"picked"}]}' AS JSON);
