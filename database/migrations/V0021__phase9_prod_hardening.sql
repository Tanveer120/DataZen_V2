-- V0021__phase9_prod_hardening.sql
-- Production hardening:
-- 1) Restrict DZ_IMMUTABILITY_CTX package access via ACCESSIBLE BY
-- 2) Track cascading deletes of DZ_REPORT_FILTER_FIELDS to protect DZ_REPORT_FILTER_OPERATORS without ORA-04091
-- 3) Widen DZ_AUDIT_EVENTS.USER_AGENT to CHAR semantics and IP_ADDRESS to VARCHAR2(64)

CREATE OR REPLACE PACKAGE DZ_IMMUTABILITY_CTX
  ACCESSIBLE BY (
    TRIGGER DZ_RV_IMMUTABLE_TRG,
    TRIGGER DZ_RCOL_IMMUTABLE_TRG,
    TRIGGER DZ_RFF_IMMUTABLE_TRG,
    TRIGGER DZ_RPARAM_IMMUTABLE_TRG,
    TRIGGER DZ_RFO_IMMUTABLE_TRG
  )
AS
  PROCEDURE clear_all;
  PROCEDURE mark_deleting(p_ver_id IN RAW);
  FUNCTION is_deleting(p_ver_id IN RAW) RETURN BOOLEAN;
  PROCEDURE mark_deleting_ff(p_ff_id IN RAW);
  FUNCTION is_deleting_ff(p_ff_id IN RAW) RETURN BOOLEAN;
END DZ_IMMUTABILITY_CTX;
/

CREATE OR REPLACE PACKAGE BODY DZ_IMMUTABILITY_CTX AS
  TYPE t_id_map IS TABLE OF PLS_INTEGER INDEX BY VARCHAR2(32);
  g_deleting_vers t_id_map;
  g_deleting_ffs  t_id_map;

  PROCEDURE clear_all IS
  BEGIN
    g_deleting_vers.DELETE;
    g_deleting_ffs.DELETE;
  END clear_all;

  PROCEDURE mark_deleting(p_ver_id IN RAW) IS
  BEGIN
    IF p_ver_id IS NOT NULL THEN
      g_deleting_vers(RAWTOHEX(p_ver_id)) := 1;
    END IF;
  END mark_deleting;

  FUNCTION is_deleting(p_ver_id IN RAW) RETURN BOOLEAN IS
  BEGIN
    IF p_ver_id IS NULL THEN
      RETURN FALSE;
    END IF;
    RETURN g_deleting_vers.EXISTS(RAWTOHEX(p_ver_id));
  END is_deleting;

  PROCEDURE mark_deleting_ff(p_ff_id IN RAW) IS
  BEGIN
    IF p_ff_id IS NOT NULL THEN
      g_deleting_ffs(RAWTOHEX(p_ff_id)) := 1;
    END IF;
  END mark_deleting_ff;

  FUNCTION is_deleting_ff(p_ff_id IN RAW) RETURN BOOLEAN IS
  BEGIN
    IF p_ff_id IS NULL THEN
      RETURN FALSE;
    END IF;
    RETURN g_deleting_ffs.EXISTS(RAWTOHEX(p_ff_id));
  END is_deleting_ff;
END DZ_IMMUTABILITY_CTX;
/

CREATE OR REPLACE TRIGGER DZ_RV_IMMUTABLE_TRG
FOR UPDATE OR DELETE ON DZ_REPORT_VERSIONS
COMPOUND TRIGGER
  FUNCTION clob_eq(a IN CLOB, b IN CLOB) RETURN BOOLEAN IS
  BEGIN
    IF a IS NULL AND b IS NULL THEN
      RETURN TRUE;
    END IF;
    IF a IS NULL OR b IS NULL THEN
      RETURN FALSE;
    END IF;
    RETURN DBMS_LOB.COMPARE(a, b) = 0;
  END clob_eq;

  FUNCTION str_eq(a IN VARCHAR2, b IN VARCHAR2) RETURN BOOLEAN IS
  BEGIN
    IF a IS NULL AND b IS NULL THEN
      RETURN TRUE;
    END IF;
    IF a IS NULL OR b IS NULL THEN
      RETURN FALSE;
    END IF;
    RETURN a = b;
  END str_eq;

  BEFORE STATEMENT IS
  BEGIN
    DZ_IMMUTABILITY_CTX.clear_all;
  END BEFORE STATEMENT;

  BEFORE EACH ROW IS
    v_allowed BOOLEAN := FALSE;
  BEGIN
    IF :OLD.STATUS = 'ARCHIVED' THEN
      RAISE_APPLICATION_ERROR(-20001, 'Archived report versions are permanently immutable.');
    END IF;

    IF :OLD.STATUS IN ('PUBLISHED', 'SUPERSEDED') THEN
      IF DELETING THEN
        RAISE_APPLICATION_ERROR(-20001, 'Published or superseded report versions cannot be deleted.');
      END IF;

      v_allowed :=
        (
          (:OLD.STATUS = 'PUBLISHED' AND :NEW.STATUS IN ('SUPERSEDED', 'ARCHIVED')) OR
          (:OLD.STATUS = 'SUPERSEDED' AND :NEW.STATUS = 'ARCHIVED')
        )
        AND :NEW.VERSION_ID = :OLD.VERSION_ID
        AND :NEW.REPORT_ID = :OLD.REPORT_ID
        AND :NEW.VERSION_NUMBER = :OLD.VERSION_NUMBER
        AND str_eq(:NEW.REPORT_MODE, :OLD.REPORT_MODE)
        AND str_eq(:NEW.SQL_MODE, :OLD.SQL_MODE)
        AND clob_eq(:NEW.SQL_TEXT, :OLD.SQL_TEXT)
        AND clob_eq(:NEW.VISUAL_DEFINITION_JSON, :OLD.VISUAL_DEFINITION_JSON)
        AND clob_eq(:NEW.DEFAULT_SORT_JSON, :OLD.DEFAULT_SORT_JSON)
        AND :NEW.ROW_LIMIT = :OLD.ROW_LIMIT
        AND :NEW.TIMEOUT_SECONDS = :OLD.TIMEOUT_SECONDS
        AND str_eq(:NEW.DEFINITION_HASH, :OLD.DEFINITION_HASH)
        AND str_eq(:NEW.PUBLISHED_BY, :OLD.PUBLISHED_BY)
        AND (
          (:NEW.PUBLISHED_AT IS NULL AND :OLD.PUBLISHED_AT IS NULL) OR
          :NEW.PUBLISHED_AT = :OLD.PUBLISHED_AT
        )
        AND str_eq(:NEW.CREATED_BY, :OLD.CREATED_BY)
        AND :NEW.CREATED_AT = :OLD.CREATED_AT;

      IF NOT v_allowed THEN
        RAISE_APPLICATION_ERROR(-20002, 'Published or superseded report versions are immutable.');
      END IF;
    ELSIF DELETING THEN
      DZ_IMMUTABILITY_CTX.mark_deleting(:OLD.VERSION_ID);
    END IF;
  END BEFORE EACH ROW;

  AFTER STATEMENT IS
  BEGIN
    DZ_IMMUTABILITY_CTX.clear_all;
  END AFTER STATEMENT;
END DZ_RV_IMMUTABLE_TRG;
/

CREATE OR REPLACE TRIGGER DZ_RFF_IMMUTABLE_TRG
FOR INSERT OR UPDATE OR DELETE ON DZ_REPORT_FILTER_FIELDS
COMPOUND TRIGGER
  PROCEDURE assert_editable_version(p_ver_id IN RAW, p_is_delete IN BOOLEAN) IS
    v_status DZ_REPORT_VERSIONS.STATUS%TYPE;
  BEGIN
    IF p_ver_id IS NULL THEN
      RETURN;
    END IF;
    IF p_is_delete AND DZ_IMMUTABILITY_CTX.is_deleting(p_ver_id) THEN
      RETURN;
    END IF;
    SELECT STATUS INTO v_status FROM DZ_REPORT_VERSIONS WHERE VERSION_ID = p_ver_id FOR UPDATE;
    IF v_status NOT IN ('DRAFT', 'TESTING') THEN
      RAISE_APPLICATION_ERROR(-20003, 'Report filter fields of published, superseded, or archived versions are immutable.');
    END IF;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RAISE_APPLICATION_ERROR(-20003, 'Parent report version not found.');
  END assert_editable_version;

  BEFORE EACH ROW IS
  BEGIN
    IF DELETING OR UPDATING THEN
      assert_editable_version(:OLD.VERSION_ID, DELETING);
      IF DELETING THEN
        DZ_IMMUTABILITY_CTX.mark_deleting_ff(:OLD.FILTER_FIELD_ID);
      END IF;
    END IF;
    IF INSERTING OR (UPDATING AND :NEW.VERSION_ID != :OLD.VERSION_ID) THEN
      assert_editable_version(:NEW.VERSION_ID, FALSE);
    END IF;
  END BEFORE EACH ROW;
END DZ_RFF_IMMUTABLE_TRG;
/

CREATE OR REPLACE TRIGGER DZ_RCOL_IMMUTABLE_TRG
FOR INSERT OR UPDATE OR DELETE ON DZ_REPORT_COLUMNS
COMPOUND TRIGGER
  PROCEDURE assert_editable_version(p_ver_id IN RAW, p_is_delete IN BOOLEAN) IS
    v_status DZ_REPORT_VERSIONS.STATUS%TYPE;
  BEGIN
    IF p_ver_id IS NULL THEN
      RETURN;
    END IF;
    IF p_is_delete AND DZ_IMMUTABILITY_CTX.is_deleting(p_ver_id) THEN
      RETURN;
    END IF;
    SELECT STATUS INTO v_status FROM DZ_REPORT_VERSIONS WHERE VERSION_ID = p_ver_id FOR UPDATE;
    IF v_status NOT IN ('DRAFT', 'TESTING') THEN
      RAISE_APPLICATION_ERROR(-20003, 'Report columns of published, superseded, or archived versions are immutable.');
    END IF;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RAISE_APPLICATION_ERROR(-20003, 'Parent report version not found.');
  END assert_editable_version;

  BEFORE EACH ROW IS
  BEGIN
    IF DELETING OR UPDATING THEN
      assert_editable_version(:OLD.VERSION_ID, DELETING);
    END IF;
    IF INSERTING OR (UPDATING AND :NEW.VERSION_ID != :OLD.VERSION_ID) THEN
      assert_editable_version(:NEW.VERSION_ID, FALSE);
    END IF;
  END BEFORE EACH ROW;
END DZ_RCOL_IMMUTABLE_TRG;
/

CREATE OR REPLACE TRIGGER DZ_RPARAM_IMMUTABLE_TRG
FOR INSERT OR UPDATE OR DELETE ON DZ_REPORT_PARAMETERS
COMPOUND TRIGGER
  PROCEDURE assert_editable_version(p_ver_id IN RAW, p_is_delete IN BOOLEAN) IS
    v_status DZ_REPORT_VERSIONS.STATUS%TYPE;
  BEGIN
    IF p_ver_id IS NULL THEN
      RETURN;
    END IF;
    IF p_is_delete AND DZ_IMMUTABILITY_CTX.is_deleting(p_ver_id) THEN
      RETURN;
    END IF;
    SELECT STATUS INTO v_status FROM DZ_REPORT_VERSIONS WHERE VERSION_ID = p_ver_id FOR UPDATE;
    IF v_status NOT IN ('DRAFT', 'TESTING') THEN
      RAISE_APPLICATION_ERROR(-20003, 'Report parameters of published, superseded, or archived versions are immutable.');
    END IF;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RAISE_APPLICATION_ERROR(-20003, 'Parent report version not found.');
  END assert_editable_version;

  BEFORE EACH ROW IS
  BEGIN
    IF DELETING OR UPDATING THEN
      assert_editable_version(:OLD.VERSION_ID, DELETING);
    END IF;
    IF INSERTING OR (UPDATING AND :NEW.VERSION_ID != :OLD.VERSION_ID) THEN
      assert_editable_version(:NEW.VERSION_ID, FALSE);
    END IF;
  END BEFORE EACH ROW;
END DZ_RPARAM_IMMUTABLE_TRG;
/

CREATE OR REPLACE TRIGGER DZ_RFO_IMMUTABLE_TRG
FOR INSERT OR UPDATE OR DELETE ON DZ_REPORT_FILTER_OPERATORS
COMPOUND TRIGGER
  PROCEDURE assert_editable_ff(p_ff_id IN RAW, p_is_delete IN BOOLEAN) IS
    v_status DZ_REPORT_VERSIONS.STATUS%TYPE;
  BEGIN
    IF p_ff_id IS NULL THEN
      RETURN;
    END IF;
    IF p_is_delete AND DZ_IMMUTABILITY_CTX.is_deleting_ff(p_ff_id) THEN
      RETURN;
    END IF;
    SELECT rv.STATUS INTO v_status
    FROM DZ_REPORT_FILTER_FIELDS ff
    JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = ff.VERSION_ID
    WHERE ff.FILTER_FIELD_ID = p_ff_id
    FOR UPDATE OF rv.STATUS;
    IF v_status NOT IN ('DRAFT', 'TESTING') THEN
      RAISE_APPLICATION_ERROR(-20003, 'Report filter operators of published, superseded, or archived versions are immutable.');
    END IF;
  EXCEPTION
    WHEN NO_DATA_FOUND THEN
      RAISE_APPLICATION_ERROR(-20003, 'Parent filter field or report version not found.');
  END assert_editable_ff;

  BEFORE EACH ROW IS
  BEGIN
    IF DELETING OR UPDATING THEN
      assert_editable_ff(:OLD.FILTER_FIELD_ID, DELETING);
    END IF;
    IF INSERTING OR (UPDATING AND :NEW.FILTER_FIELD_ID != :OLD.FILTER_FIELD_ID) THEN
      assert_editable_ff(:NEW.FILTER_FIELD_ID, FALSE);
    END IF;
  END BEFORE EACH ROW;
END DZ_RFO_IMMUTABLE_TRG;
/

BEGIN
  EXECUTE IMMEDIATE 'ALTER TABLE DZ_AUDIT_EVENTS MODIFY (IP_ADDRESS VARCHAR2(64), USER_AGENT VARCHAR2(512 CHAR))';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE NOT IN (-1442, -1451) THEN RAISE; END IF;
END;
/
