"""Lambda-parser coverage for the per-article revision migration."""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_lambda_parser import HERE, LAMBDA, ROOT, VALIDATOR


class ArticleRevisionLambdaParserTests(unittest.TestCase):
    def test_article_revision_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_article_revision_upgrade.sql"
        self.assertIn(migration, manifest)
        self.assertGreater(
            manifest.index(migration),
            manifest.index("tanah_article_content_hash_upgrade.sql"),
        )
        self.assertLess(
            manifest.index(migration),
            manifest.index("tanah_reading_metrics_upgrade.sql"),
            "article revision must exist before metric cache-invalidation triggers",
        )
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus one guarded column block
        # (SET/PREPARE/EXECUTE/DEALLOCATE) plus the trigger.
        self.assertEqual(len(statements), 7)
        self.assertIn(
            "CREATE TRIGGER IF NOT EXISTS trg_tanah_article_revision_update", processed
        )
        self.assertIn("SET NEW.revision = IF(NEW.revision <=> OLD.revision", processed)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertEqual(VALIDATOR.parse_statements(processed), statements)


if __name__ == "__main__":
    unittest.main()
