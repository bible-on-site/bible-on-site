-- Widen the note location index so the deterministic perush-search candidate
-- ordering (perek, pasuk, commentary, fragment) can ride one index. Existing
-- rows are kept, databases with the former two-column index converge in one
-- atomic alter, and the script is safe to re-run on every deploy.
SET @noteIndexSql = (
    SELECT CASE
        WHEN COUNT(*) = 0 THEN
            'ALTER TABLE note ADD KEY idx_note_perek_pasuk (perek_id, pasuk, perush_id, note_idx)'
        WHEN COUNT(*) = 4
            AND SUM((SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'perek_id')
                + (SEQ_IN_INDEX = 2 AND COLUMN_NAME = 'pasuk')
                + (SEQ_IN_INDEX = 3 AND COLUMN_NAME = 'perush_id')
                + (SEQ_IN_INDEX = 4 AND COLUMN_NAME = 'note_idx')) = 4
        THEN 'SELECT 1'
        ELSE
            'ALTER TABLE note DROP INDEX idx_note_perek_pasuk, ADD KEY idx_note_perek_pasuk (perek_id, pasuk, perush_id, note_idx)'
    END
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note'
        AND INDEX_NAME = 'idx_note_perek_pasuk'
);
PREPARE noteIndexUpgrade FROM @noteIndexSql;
EXECUTE noteIndexUpgrade;
DEALLOCATE PREPARE noteIndexUpgrade;
