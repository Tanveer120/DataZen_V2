-- V0015__add_report_export_and_viz_settings.sql
-- Adds per-report admin controls for allowed export formats and visualizations.
-- Defaults: only Excel (xlsx) export enabled, no visualizations enabled.

DECLARE
  v_cnt NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_cnt
  FROM USER_TAB_COLUMNS
  WHERE TABLE_NAME = 'DZ_REPORTS' AND COLUMN_NAME = 'ALLOWED_EXPORTS';

  IF v_cnt = 0 THEN
    EXECUTE IMMEDIATE '
      ALTER TABLE DZ_REPORTS ADD (
        ALLOWED_EXPORTS VARCHAR2(64) DEFAULT ''xlsx'' NOT NULL
      )';
  END IF;
END;
/

DECLARE
  v_cnt NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_cnt
  FROM USER_TAB_COLUMNS
  WHERE TABLE_NAME = 'DZ_REPORTS' AND COLUMN_NAME = 'ALLOWED_VISUALIZATIONS';

  IF v_cnt = 0 THEN
    EXECUTE IMMEDIATE '
      ALTER TABLE DZ_REPORTS ADD (
        ALLOWED_VISUALIZATIONS VARCHAR2(64) DEFAULT ''NONE'' NOT NULL
      )';
  END IF;
END;
/
