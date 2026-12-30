-- V0017__phase3_role_separation.sql
-- Phase 3 security hardening: introduce explicit data-bypass and execution-cancel permissions,
-- and remove admin.surface from the read-only AUDITOR role.

MERGE INTO DZ_PERMISSIONS p USING (
  SELECT 'report.access.all'    AS CODE, 'Bypass per-report grants and view restricted columns' AS DESCRIPT, 'REPORT' AS CAT FROM DUAL UNION ALL
  SELECT 'execution.cancel.all',         'Cancel any user in-flight report execution',             'AUDIT'           FROM DUAL
) src ON (p.PERMISSION_CODE = src.CODE)
WHEN NOT MATCHED THEN INSERT (PERMISSION_ID, PERMISSION_CODE, DESCRIPTION, CATEGORY)
  VALUES (SYS_GUID(), src.CODE, src.DESCRIPT, src.CAT)
/

-- SYS_ADMIN receives both new permissions
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'SYS_ADMIN'
    AND p.PERMISSION_CODE IN ('report.access.all', 'execution.cancel.all')
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID)
/

-- REPORT_ADMIN receives execution.cancel.all (not report.access.all)
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'REPORT_ADMIN'
    AND p.PERMISSION_CODE = 'execution.cancel.all'
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID)
/

-- Revoke admin.surface from AUDITOR on existing databases
DELETE FROM DZ_ROLE_PERMISSIONS
WHERE ROLE_ID IN (SELECT ROLE_ID FROM DZ_ROLES WHERE UPPER(ROLE_CODE) = 'AUDITOR')
  AND PERMISSION_ID IN (SELECT PERMISSION_ID FROM DZ_PERMISSIONS WHERE PERMISSION_CODE = 'admin.surface')
/
