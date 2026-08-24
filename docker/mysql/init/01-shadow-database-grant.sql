-- `prisma migrate dev` diffs the schema against a throwaway "shadow" database
-- that it creates and drops on each run. The application user only has rights on
-- the `hrms` database, so grant it rights on the shadow databases too — matched
-- by prefix, since Prisma appends a fresh UUID to the name every time.
--
-- Development only. Production uses `prisma migrate deploy`, which applies
-- already-generated migrations and needs no shadow database.
GRANT ALL PRIVILEGES ON `prisma_migrate_shadow_db%`.* TO 'hrms'@'%';
FLUSH PRIVILEGES;
