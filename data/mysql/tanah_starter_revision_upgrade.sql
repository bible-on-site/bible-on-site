-- Durable starter-input revision counter for conditional native-app refreshes.
-- Existing content is retained. Safe to re-run on every deploy.
--
-- The data-deploy Lambda rewrites every table-creation statement it can see
-- into DROP plus CREATE, which would reset the counter, so the DDL below is
-- built inside a string the rewriter cannot match. Never write the creation
-- keywords literally in this file, including in comments.
--
-- One singleton row holds the revision. Row-level triggers increment it for
-- writes through every path, including direct SQL migrations and admin writes:
-- authors, article rows, reading metrics, verified covering rows, and recurring
-- Hebrew-date overrides. The API probe reads only this one row, never the
-- starter input tables or their large article text columns.
-- Comment lines above stay free of semicolons and apostrophes because the
-- deploy Lambda splits statements without tracking comments.

SET @starterRevisionSql = CONCAT('CREATE ', 'TABLE IF NOT EXISTS tanah_starter_revision (
    id TINYINT NOT NULL PRIMARY KEY,
    revision BIGINT NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT chk_starter_revision_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
PREPARE starterRevisionUpgrade FROM @starterRevisionSql;
EXECUTE starterRevisionUpgrade;
DEALLOCATE PREPARE starterRevisionUpgrade;

INSERT INTO tanah_starter_revision (id, revision)
VALUES (1, 1)
ON DUPLICATE KEY UPDATE id = id;

DROP TRIGGER IF EXISTS trg_starter_author_insert;
CREATE TRIGGER trg_starter_author_insert
AFTER INSERT ON tanah_author
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_author_update;
CREATE TRIGGER trg_starter_author_update
AFTER UPDATE ON tanah_author
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_author_delete;
CREATE TRIGGER trg_starter_author_delete
AFTER DELETE ON tanah_author
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_article_insert;
CREATE TRIGGER trg_starter_article_insert
AFTER INSERT ON tanah_article
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_article_update;
CREATE TRIGGER trg_starter_article_update
AFTER UPDATE ON tanah_article
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_article_delete;
CREATE TRIGGER trg_starter_article_delete
AFTER DELETE ON tanah_article
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_metric_insert;
CREATE TRIGGER trg_starter_metric_insert
AFTER INSERT ON tanah_article_metric
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_metric_update;
CREATE TRIGGER trg_starter_metric_update
AFTER UPDATE ON tanah_article_metric
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_metric_delete;
CREATE TRIGGER trg_starter_metric_delete
AFTER DELETE ON tanah_article_metric
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_covering_source_insert;
CREATE TRIGGER trg_starter_covering_source_insert
AFTER INSERT ON tanah_article_covering_source
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_covering_source_update;
CREATE TRIGGER trg_starter_covering_source_update
AFTER UPDATE ON tanah_article_covering_source
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_covering_source_delete;
CREATE TRIGGER trg_starter_covering_source_delete
AFTER DELETE ON tanah_article_covering_source
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_hebrew_date_insert;
CREATE TRIGGER trg_starter_hebrew_date_insert
AFTER INSERT ON tanah_article_hebrew_date
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_hebrew_date_update;
CREATE TRIGGER trg_starter_hebrew_date_update
AFTER UPDATE ON tanah_article_hebrew_date
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;

DROP TRIGGER IF EXISTS trg_starter_hebrew_date_delete;
CREATE TRIGGER trg_starter_hebrew_date_delete
AFTER DELETE ON tanah_article_hebrew_date
FOR EACH ROW
UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1;
