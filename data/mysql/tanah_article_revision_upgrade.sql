-- Per-article content revision for durable native-app article caching.
-- Existing rows start at revision 1. A BEFORE UPDATE trigger advances the
-- revision on every article-row save, whichever writer (admin editor, API
-- relationship mutation, or data migration) performs it. Writers that already
-- increment the column explicitly keep that value rather than incrementing
-- twice. The column and trigger are additive and idempotent, so repeated deploys preserve rows.
-- Comment lines above stay free of semicolons and apostrophes because the
-- deploy Lambda splits statements without tracking comments.

SET @articleRevisionColumnUpgrade = (
    SELECT IF(
        (SELECT COUNT(*) FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tanah_article'
           AND COLUMN_NAME = 'revision') > 0,
        'SELECT 1',
        'ALTER TABLE tanah_article ADD COLUMN revision INT NOT NULL DEFAULT 1'
    )
);
PREPARE articleRevisionColumnUpgrade FROM @articleRevisionColumnUpgrade;
EXECUTE articleRevisionColumnUpgrade;
DEALLOCATE PREPARE articleRevisionColumnUpgrade;

CREATE TRIGGER IF NOT EXISTS trg_tanah_article_revision_update
BEFORE UPDATE ON tanah_article
FOR EACH ROW
SET NEW.revision = IF(NEW.revision <=> OLD.revision, OLD.revision + 1, NEW.revision);
