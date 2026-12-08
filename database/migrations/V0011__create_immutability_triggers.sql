-- V0011__create_immutability_triggers.sql
-- Prevent mutation of PUBLISHED or SUPERSEDED report versions and their metadata

--@delimiter $$
CREATE OR REPLACE TRIGGER DZ_RV_IMMUTABLE_TRG
BEFORE UPDATE OR DELETE ON DZ_REPORT_VERSIONS
FOR EACH ROW
BEGIN
  IF :OLD.STATUS IN ('PUBLISHED', 'SUPERSEDED') THEN
    IF DELETING THEN
      RAISE_APPLICATION_ERROR(-20001, 'Published or superseded report versions cannot be deleted.');
    END IF;
    -- Allow status transition PUBLISHED -> SUPERSEDED or ARCHIVED only
    IF NOT (
      :OLD.STATUS = 'PUBLISHED'
      AND :NEW.STATUS IN ('SUPERSEDED', 'ARCHIVED')
      AND NVL(:NEW.REPORT_MODE, '-') = NVL(:OLD.REPORT_MODE, '-')
      AND NVL(:NEW.DEFINITION_HASH, '-') = NVL(:OLD.DEFINITION_HASH, '-')
    ) THEN
      RAISE_APPLICATION_ERROR(-20002, 'Published or superseded report versions are immutable.');
    END IF;
  END IF;
END;
$$
