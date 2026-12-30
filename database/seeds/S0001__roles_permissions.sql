-- S0001__roles_permissions.sql
-- Seed permissions catalogue and system roles (SYS_ADMIN, REPORT_ADMIN, USER, AUDITOR)

MERGE INTO DZ_PERMISSIONS p USING (
  SELECT 'user.manage'              AS CODE, 'Manage users and overrides' AS DESCRIPT, 'ADMIN'  AS CAT FROM DUAL UNION ALL
  SELECT 'role.manage',             'Manage roles',               'ADMIN'  FROM DUAL UNION ALL
  SELECT 'directory.manage',        'Manage AD group mappings',   'ADMIN'  FROM DUAL UNION ALL
  SELECT 'datasource.manage',       'Manage data sources',        'DATA'   FROM DUAL UNION ALL
  SELECT 'report.create',           'Create and edit reports',    'REPORT' FROM DUAL UNION ALL
  SELECT 'report.edit.any',         'Edit any report',            'REPORT' FROM DUAL UNION ALL
  SELECT 'report.publish',          'Publish reports',            'REPORT' FROM DUAL UNION ALL
  SELECT 'report.archive',          'Archive reports',            'REPORT' FROM DUAL UNION ALL
  SELECT 'report.permission.manage','Manage report permissions',  'REPORT' FROM DUAL UNION ALL
  SELECT 'report.access.all',       'Bypass report ACLs and hidden columns', 'REPORT' FROM DUAL UNION ALL
  SELECT 'report.run',              'Run permitted reports',      'REPORT' FROM DUAL UNION ALL
  SELECT 'template.manage.own',     'Manage own templates',       'REPORT' FROM DUAL UNION ALL
  SELECT 'execution.view.all',      'View all executions',        'AUDIT'  FROM DUAL UNION ALL
  SELECT 'execution.cancel.all',    'Cancel any user execution',  'AUDIT'  FROM DUAL UNION ALL
  SELECT 'audit.view',              'View audit trail',           'AUDIT'  FROM DUAL UNION ALL
  SELECT 'settings.manage',         'Manage application settings','ADMIN'  FROM DUAL UNION ALL
  SELECT 'admin.surface',           'Access admin console',       'ADMIN'  FROM DUAL
) src ON (p.PERMISSION_CODE = src.CODE)
WHEN NOT MATCHED THEN INSERT (PERMISSION_ID, PERMISSION_CODE, DESCRIPTION, CATEGORY)
  VALUES (SYS_GUID(), src.CODE, src.DESCRIPT, src.CAT);

MERGE INTO DZ_ROLES r USING (
  SELECT 'SYS_ADMIN'    AS CODE, 'System Administrator'  AS NAME, 'Full system access'                  AS DESCRIPT, 'Y' AS SYS FROM DUAL UNION ALL
  SELECT 'REPORT_ADMIN',         'Report Administrator',  'Manage reports and data sources',                 'Y'         FROM DUAL UNION ALL
  SELECT 'USER',                 'Standard User',         'Run permitted reports and manage own templates',  'Y'         FROM DUAL UNION ALL
  SELECT 'AUDITOR',              'Auditor',               'Read-only access to audit trail and executions',  'Y'         FROM DUAL
) src ON (UPPER(r.ROLE_CODE) = UPPER(src.CODE))
WHEN NOT MATCHED THEN INSERT (ROLE_ID, ROLE_CODE, ROLE_NAME, DESCRIPTION, IS_SYSTEM, IS_ACTIVE)
  VALUES (SYS_GUID(), src.CODE, src.NAME, src.DESCRIPT, src.SYS, 'Y');

-- SYS_ADMIN gets all permissions
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'SYS_ADMIN'
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID);

-- REPORT_ADMIN
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'REPORT_ADMIN'
    AND p.PERMISSION_CODE IN (
      'datasource.manage','report.create','report.edit.any','report.publish',
      'report.archive','report.permission.manage','report.run','template.manage.own',
      'execution.view.all','execution.cancel.all','admin.surface'
    )
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID);

-- USER
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'USER'
    AND p.PERMISSION_CODE IN ('report.run','template.manage.own')
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID);

-- AUDITOR
MERGE INTO DZ_ROLE_PERMISSIONS rp USING (
  SELECT r.ROLE_ID, p.PERMISSION_ID
  FROM DZ_ROLES r, DZ_PERMISSIONS p
  WHERE UPPER(r.ROLE_CODE) = 'AUDITOR'
    AND p.PERMISSION_CODE IN ('audit.view','execution.view.all')
) src ON (rp.ROLE_ID = src.ROLE_ID AND rp.PERMISSION_ID = src.PERMISSION_ID)
WHEN NOT MATCHED THEN INSERT (ROLE_ID, PERMISSION_ID) VALUES (src.ROLE_ID, src.PERMISSION_ID);
