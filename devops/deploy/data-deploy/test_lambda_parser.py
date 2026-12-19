"""Exercise the real Lambda SQL helpers without AWS or third-party imports."""

import importlib.util
import io
import json
import re
import sqlite3
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import MagicMock, patch


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
MIGRATION = "tanahpedia_alter_mention_decoration.sql"


def load_helpers(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    # The helpers do not call AWS or MySQL. Stub only those optional imports.
    with patch.dict(sys.modules, {
        "boto3": types.ModuleType("boto3"),
        "pymysql": types.ModuleType("pymysql"),
    }):
        spec.loader.exec_module(module)
    return module


LAMBDA = load_helpers(
    ROOT / "docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
)
VALIDATOR = load_helpers(
    HERE / "validate_lambda_parser.py",
)


class ChunkedBody:
    def __init__(self, sql):
        """Encode the SQL as the bytes returned by an S3 response body."""
        self.content = sql.encode("utf-8")

    def iter_chunks(self, chunk_size):
        # Cross SQL keyword boundaries as a real S3 stream can.
        for offset in range(0, len(self.content), 13):
            yield self.content[offset:offset + 13]


class LocalConnection:
    """SQLite executes the common table DDL; MySQL session settings are ignored."""

    def __init__(self):
        """Create an isolated in-memory database for each parser case."""
        self.database = sqlite3.connect(":memory:")

    def cursor(self):
        return self

    def __enter__(self):
        """Expose this adapter through the MySQL cursor context interface."""
        return self

    def __exit__(self, *_args):
        """Allow execution failures to propagate to the test runner."""
        return False

    def execute(self, statement):
        if not statement.startswith("SET FOREIGN_KEY_CHECKS"):
            self.database.execute(statement)

    def close(self):
        self.database.close()


class LambdaParserSafetyTests(unittest.TestCase):
    def test_canonical_preparer_rejects_inputs_outside_its_repo_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            foreign = Path(directory) / "tanah_static_structure.sql"
            foreign.write_text("SELECT 1;", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "canonical reference input"):
                VALIDATOR.prepare_reference_file(foreign)

    def test_canonical_preparer_explains_a_missing_node_runtime(self):
        source = ROOT / "data" / "mysql" / "tanah_static_structure.sql"
        with patch.object(VALIDATOR, "which", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "Node.js is required"):
                VALIDATOR.prepare_reference_file(source)

    @unittest.skipIf(sys.platform == "win32", "Unix tool-manager symlinks")
    def test_canonical_preparer_preserves_the_node_shim_name(self):
        source = ROOT / "data" / "mysql" / "tanah_static_structure.sql"
        with tempfile.TemporaryDirectory() as directory:
            shim = Path(directory) / "node"
            shim.symlink_to(sys.executable)
            with (
                patch.object(VALIDATOR, "which", return_value=str(shim)),
                patch.object(VALIDATOR.subprocess, "check_output", return_value="SELECT 1;") as run,
            ):
                self.assertEqual(VALIDATOR.prepare_reference_file(source), "SELECT 1;")
            self.assertEqual(run.call_args.args[0][0], str(shim.absolute()))

    def execute_sql(self, connection, sql, streaming):
        if streaming:
            LAMBDA.execute_sql_streaming(ChunkedBody(sql), connection)
        else:
            for statement in LAMBDA.parse_statements(LAMBDA.preprocess_sql(sql)):
                connection.execute(statement)

    def test_additive_table_migrations_preserve_rows_on_repeated_deploys(self):
        for streaming in (False, True):
            for clause in ("CREATE TABLE IF NOT EXISTS", "create table if\nnot exists"):
                with self.subTest(streaming=streaming, clause=clause):
                    connection = LocalConnection()
                    self.addCleanup(connection.close)
                    sql = f"{clause} annotations (id INTEGER PRIMARY KEY, content TEXT);"
                    self.execute_sql(connection, sql, streaming)
                    connection.database.execute("INSERT INTO annotations VALUES (1, 'קיים')")
                    self.execute_sql(connection, sql, streaming)
                    self.execute_sql(connection, sql, streaming)
                    self.assertEqual(
                        connection.database.execute("SELECT * FROM annotations").fetchall(),
                        [(1, "קיים")],
                    )

    def test_plain_bootstrap_table_replacement_is_unchanged(self):
        for streaming in (False, True):
            with self.subTest(streaming=streaming):
                connection = LocalConnection()
                self.addCleanup(connection.close)
                sql = "CREATE TABLE bootstrap (id INTEGER);"
                self.execute_sql(connection, sql, streaming)
                connection.database.execute("INSERT INTO bootstrap VALUES (1)")
                self.execute_sql(connection, sql, streaming)
                self.assertEqual(connection.database.execute("SELECT * FROM bootstrap").fetchall(), [])

    def test_reading_metrics_migration_is_lambda_safe(self):
        path = ROOT / "data/mysql" / "tanah_reading_metrics_upgrade.sql"
        VALIDATOR.validate_lambda_safe_comments(path)
        processed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus 8 tables x SET/PREPARE/EXECUTE/DEALLOCATE.
        self.assertEqual(len(statements), 34)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE)\b")

    def test_article_revision_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_article_revision_upgrade.sql"
        self.assertIn(migration, manifest)
        self.assertGreater(
            manifest.index(migration),
            manifest.index("tanah_article_content_hash_upgrade.sql"),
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

    def test_starter_revision_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_starter_revision_upgrade.sql"
        self.assertIn(migration, manifest)
        for dependency in (
            "tanah_article_covering_source_upgrade.sql",
            "tanah_article_hebrew_date_upgrade.sql",
            "tanah_reading_metrics_upgrade.sql",
        ):
            self.assertGreater(manifest.index(migration), manifest.index(dependency))
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        processed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        statements = LAMBDA.parse_statements(processed)
        # Two session settings, one four-statement table bootstrap, one singleton
        # seed, and fifteen IF NOT EXISTS trigger creates.
        self.assertEqual(len(statements), 22)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE)\b")
        self.assertNotIn("CREATE TABLE", processed.upper().replace("CREATE ', 'TABLE", ""))
        for table in (
            "tanah_author",
            "tanah_article",
            "tanah_article_metric",
            "tanah_article_covering_source",
            "tanah_article_hebrew_date",
        ):
            for action in ("insert", "update", "delete"):
                trigger_prefix = table.removeprefix("tanah_article_").removeprefix("tanah_")
                self.assertIn(f"CREATE TRIGGER IF NOT EXISTS trg_starter_{trigger_prefix}_{action}", processed)

    def test_dedication_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        self.assertIn("tanah_dedication_upgrade.sql", manifest)
        path = ROOT / "data/mysql" / "tanah_dedication_upgrade.sql"
        VALIDATOR.validate_lambda_safe_comments(path)
        processed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus 18 idempotent blocks (bootstrap creates,
        # guarded column adds, guarded FK adds and the scope link tables),
        # each a SET/PREPARE/EXECUTE/DEALLOCATE group.
        self.assertEqual(len(statements), 74)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE)\b")
        # The rewriter must not see literal table-creation keywords: every
        # new or preserved dedication table is built inside a string.
        self.assertNotIn("CREATE TABLE", processed.upper().replace("CREATE ', 'TABLE", ""))

    def test_web_push_upgrade_is_in_manifest_and_additive(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_web_push_upgrade.sql"
        self.assertIn(migration, manifest)
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        # Two session settings plus two SET/PREPARE/EXECUTE/DEALLOCATE blocks.
        self.assertEqual(len(LAMBDA.parse_statements(processed)), 10)
        self.assertIn(
            "ADD COLUMN last_daily_reminder_date CHAR(10) NULL DEFAULT NULL, ALGORITHM=INSTANT",
            processed,
        )
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)

    def test_push_device_upgrade_is_in_manifest_and_additive(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_push_device_upgrade.sql"
        self.assertIn(migration, manifest)
        self.assertGreater(manifest.index(migration), manifest.index("tanah_web_push_upgrade.sql"))
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        # Two session settings plus two SET/PREPARE/EXECUTE/DEALLOCATE blocks
        # (table bootstrap and guarded verified-identity column).
        self.assertEqual(len(LAMBDA.parse_statements(processed)), 10)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)

    def test_telegram_upgrade_is_additive_and_follows_saved_bulletin_schema(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanah_daily_bulletin_telegram_upgrade.sql"
        self.assertIn(migration, manifest)
        self.assertLess(manifest.index("tanah_daily_bulletin_upgrade.sql"), manifest.index(migration))
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        # Two session settings, two four-statement DDL blocks, one INSERT IGNORE.
        self.assertEqual(len(LAMBDA.parse_statements(processed)), 11)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertNotIn("CREATE TABLE", processed.upper().replace("CREATE ', 'TABLE", ""))
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertIn("INSERT IGNORE INTO tanah_daily_bulletin_telegram_settings (id) VALUES (1)", source)

    def test_dedication_seed_data_is_in_manifest_and_idempotent(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        self.assertIn("tanah_dedication_data.sql", manifest)
        self.assertLess(
            manifest.index("tanah_dedication_upgrade.sql"),
            manifest.index("tanah_dedication_data.sql"),
        )
        path = ROOT / "data/mysql" / "tanah_dedication_data.sql"
        VALIDATOR.validate_lambda_safe_comments(path)
        processed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        statements = LAMBDA.parse_statements(processed)
        # 2 session settings + 3 type guards x (SET + INSERT)
        # + 5 records x (INSERT + SET + INSERT IGNORE + INSERT IGNORE).
        self.assertEqual(len(statements), 28)
        # Seed content must never wipe anything.
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|REPLACE|CREATE)\b")
        for subject in ("מרדכי בן זאב", "יעל בת רחל", "מזל בת רחל", "עלושה בת גֿזלה", "ראובן בן יקוט"):
            self.assertIn(subject, processed)

    def test_external_reference_schema_precedes_its_seed_and_never_drops(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        for name in ("perushim_data.sql", "tanahpedia_seed_data.sql", "external_reference_structure.sql"):
            self.assertLess(manifest.index(name), manifest.index("external_reference_data.sql"))
        structure = LAMBDA.preprocess_sql((ROOT / "data/mysql/external_reference_structure.sql").read_text(encoding="utf-8"))
        self.assertRegex(structure, r"CREATE TABLE IF NOT EXISTS `external_reference`")
        self.assertRegex(structure, r"CREATE TABLE IF NOT EXISTS `external_reference_seed`")
        self.assertNotRegex(structure, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE)\b")
        path = ROOT / "data/mysql/external_reference_data.sql"
        VALIDATOR.validate_lambda_safe_comments(path)
        seed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        # 2 session settings + PARSHAN rebuild (DELETE + INSERT) + guarded
        # entity insert + entity-claim insert (#3330 admin-owned mappings).
        self.assertEqual(len(LAMBDA.parse_statements(seed)), 6)
        # Only the regenerated PARSHAN rows are ever wiped.
        self.assertEqual([m.strip() for m in re.findall(r"(?im)^\s*DELETE\b.*$", seed)], ["DELETE FROM external_reference WHERE subject_kind = 'PARSHAN';"])
        self.assertNotRegex(seed, r"(?im)^\s*(?:DROP|TRUNCATE|CREATE)\b")
        self.assertNotIn("'TANAH_AUTHOR'", seed)
        # Entity mappings are admin-owned: never upserted over an editor row,
        # and skipped once claimed, so reruns cannot resurrect deletes.
        self.assertNotIn("ON DUPLICATE KEY UPDATE", seed)
        self.assertIn("external_reference_seed", seed)
        entity_insert = next(
            s for s in LAMBDA.parse_statements(seed)
            if s.startswith("INSERT INTO external_reference")
            and "TANAHPEDIA_ENTITY" in s
        )
        self.assertIn("NOT EXISTS", entity_insert)
        self.assertIn("external_reference_seed", entity_insert)

    def test_mention_schema_is_in_manifest_and_remains_one_additive_statement(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        self.assertIn(MIGRATION, manifest)
        path = ROOT / "data/mysql" / MIGRATION
        VALIDATOR.validate_lambda_safe_comments(path)
        processed = LAMBDA.preprocess_sql(path.read_text(encoding="utf-8"))
        statements = LAMBDA.parse_statements(processed)
        self.assertEqual(len(statements), 3)  # Two session settings and one CREATE.
        self.assertRegex(processed, r"CREATE TABLE IF NOT EXISTS `tanahpedia_mention_decoration`")
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(path.read_text(encoding="utf-8")), processed)

    def test_both_channel_upgrades_follow_the_shared_schema_once(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        base = manifest.index("tanah_daily_bulletin_upgrade.sql")
        for name in ("tanah_daily_bulletin_telegram_upgrade.sql", "tanah_daily_bulletin_whatsapp_upgrade.sql"):
            with self.subTest(migration=name):
                self.assertEqual(manifest.count(name), 1)
                self.assertLess(base, manifest.index(name))

    def test_place_polygon_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanahpedia_alter_place_polygon.sql"
        self.assertIn(migration, manifest)
        self.assertLess(manifest.index(migration), manifest.index("tanahpedia_seed_data.sql"))
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus one SET/PREPARE/EXECUTE/DEALLOCATE block.
        self.assertEqual(len(statements), 6)
        self.assertIn("ADD COLUMN polygon json DEFAULT NULL", processed)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertEqual(VALIDATOR.parse_statements(processed), statements)

    def test_entry_synonym_index_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "tanahpedia_alter_entry_synonym.sql"
        self.assertIn(migration, manifest)
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus one SET/PREPARE/EXECUTE/DEALLOCATE block.
        self.assertEqual(len(statements), 6)
        self.assertRegex(
            processed,
            r"ALTER TABLE tanahpedia_entry_synonym ADD KEY idx_entry_synonym_name \(name\)",
        )
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertEqual(VALIDATOR.parse_statements(processed), statements)

    def test_note_location_index_upgrade_is_in_manifest_and_lambda_safe(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        migration = "perushim_note_index_upgrade.sql"
        self.assertIn(migration, manifest)
        self.assertLess(manifest.index("perushim_structure.sql"), manifest.index(migration))
        self.assertLess(manifest.index(migration), manifest.index("perushim_data.sql"))
        structure = (ROOT / "data/mysql/perushim_structure.sql").read_text(encoding="utf-8")
        self.assertIn(
            "KEY `idx_note_perek_pasuk` (`perek_id`, `pasuk`, `perush_id`, `note_idx`)",
            structure,
        )
        path = ROOT / "data/mysql" / migration
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        statements = LAMBDA.parse_statements(processed)
        # Two session settings plus one SET/PREPARE/EXECUTE/DEALLOCATE block.
        self.assertEqual(len(statements), 6)
        self.assertIn(
            "ALTER TABLE note ADD KEY idx_note_perek_pasuk (perek_id, pasuk, perush_id, note_idx)",
            processed,
        )
        self.assertNotRegex(processed, r"(?im)^\s*(?:TRUNCATE|DELETE|UPDATE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertEqual(VALIDATOR.parse_statements(processed), statements)

    def test_whatsapp_upgrade_is_additive_and_all_prepared_blocks_survive_parser(self):
        manifest = json.loads((HERE / "sql-files.json").read_text(encoding="utf-8"))
        filename = "tanah_daily_bulletin_whatsapp_upgrade.sql"
        self.assertIn(filename, manifest)
        self.assertLess(manifest.index("tanah_daily_bulletin_upgrade.sql"), manifest.index(filename))
        path = ROOT / "data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql"
        VALIDATOR.validate_lambda_safe_comments(path)
        source = path.read_text(encoding="utf-8")
        processed = LAMBDA.preprocess_sql(source)
        statements = LAMBDA.parse_statements(processed)
        # Two session settings, three complete prepared DDL groups, one default.
        self.assertEqual(len(statements), 15)
        self.assertNotRegex(processed, r"(?im)^\s*(?:DROP|TRUNCATE|DELETE|REPLACE)\b")
        self.assertEqual(VALIDATOR.preprocess_sql(source), processed)
        self.assertEqual(VALIDATOR.parse_statements(processed), statements)
        for operation in ("PREPARE whatsappUpgrade", "EXECUTE whatsappUpgrade", "DEALLOCATE PREPARE whatsappUpgrade"):
            self.assertEqual(sum(statement.startswith(operation) for statement in statements), 3)
        self.assertEqual(sum("INSERT IGNORE INTO tanah_daily_bulletin_whatsapp_settings" in statement for statement in statements), 1)
        self.assertIn("DEFAULT ''test''", processed)

    def test_commentator_seed_uses_the_issue_3770_people_and_aliases(self):
        source = (ROOT / "data/mysql/tanahpedia_commentator_data.sql").read_text(encoding="utf-8")
        people = [
            "הרב חיים יוסף דוד אזולאי",
            "הרב מאיר שמחה הכהן מדבינסק",
            "הרב יעקב צבי מקלנבורג",
            "הרב ברוך הלוי אפשטיין",
            "הרב אשר וסרטיל",
            "הרב משה איסרליש",
            "הרב נפתלי צבי יהודה ברלין",
            "הרב אליהו בן שלמה זלמן",
            "הרב מאיר ליבוש בן יחיאל מיכל וייזר",
            "הרב יוסף רוזין",
        ]
        for name in people:
            with self.subTest(person=name):
                self.assertIn(name, source)
        self.assertEqual(source.count("INSERT INTO tanahpedia_person_role_commentator"), 10)
        self.assertEqual(source.count("INSERT INTO tanahpedia_entry_synonym"), 28)
        for alias in ("החיד\"א", "רמ\"א", "נצי\"ב", "הגר\"א", "מלבי\"ם", "הרוגצ''ובר"):
            self.assertIn(alias, source)


class LinearParseTests(unittest.TestCase):
    def test_parse_statements_scans_one_buffer_forward(self):
        sql = "SET x = 'semi;colon';\nINSERT INTO notes VALUES ('it''s; fine');\nSELECT 1"
        for module in (LAMBDA, VALIDATOR):
            with self.subTest(module=module.__name__):
                expected = module.parse_statements(sql)
                original = module.find_statement_end
                calls = []

                def tracing(buf, start=0):
                    calls.append((buf, start))
                    return original(buf, start)

                with patch.object(module, "find_statement_end", side_effect=tracing):
                    self.assertEqual(module.parse_statements(sql), expected)
                self.assertGreaterEqual(len(calls), 2)
                self.assertTrue(all(buf is sql for buf, _ in calls))
                starts = [start for _, start in calls]
                self.assertEqual(starts, sorted(starts))
                self.assertEqual(len(starts), len(set(starts)))


class CommentScannerTests(unittest.TestCase):
    """Every MySQL comment form must be scanned for Lambda-hostile content."""

    def _scan(self, sql):
        with tempfile.NamedTemporaryFile(
            "w", suffix=".sql", delete=False, encoding="utf-8"
        ) as handle:
            handle.write(sql)
        path = Path(handle.name)
        try:
            VALIDATOR.validate_lambda_safe_comments(path)
        finally:
            path.unlink()

    def _assert_rejected(self, sql):
        with self.assertRaises(ValueError):
            self._scan(sql)

    def test_semicolon_inside_hash_comment_is_rejected(self):
        self._assert_rejected("# note; next\nCREATE TABLE t (id INT);")

    def test_semicolon_inside_block_comment_is_rejected(self):
        self._assert_rejected("/* note; next */\nCREATE TABLE t (id INT);")

    def test_semicolon_inside_inline_line_comment_is_rejected(self):
        self._assert_rejected("SET x = 1; -- note; next\nSET y = 2;")

    def test_apostrophe_inside_line_comment_is_rejected(self):
        self._assert_rejected("-- don't do this\nSET y = 2;")

    def test_create_keywords_inside_block_comment_are_rejected(self):
        self._assert_rejected("/* CREATE TABLE stale */\nSET x = 1;")

    def test_semicolon_inside_conditional_comment_is_rejected(self):
        self._assert_rejected("/*!40101 SET x = 1; y = 2 */\nSET z = 3;")

    def test_mysql_conditional_comments_allow_quoted_strings(self):
        # `/*!` contents are executable MySQL, apostrophes are normal there.
        self._scan("/*!40103 SET TIME_ZONE='+00:00' */;\nSET y = 2;")

    def test_comment_like_text_inside_a_string_is_accepted(self):
        self._scan("SET x = '# not a comment; it''s a string';")

    def test_double_dash_without_whitespace_is_not_a_comment(self):
        self._scan("SET x = 5--2;")


class ValidatorTargetTests(unittest.TestCase):
    """Parsing must never implicitly execute migrations on a shared database."""

    def test_no_arguments_do_not_connect_even_with_db_url_in_environment(self):
        database = MagicMock()
        with patch.object(sys, "argv", ["validate_lambda_parser.py"]), \
                patch.dict("os.environ", {"DB_URL": "mysql://localhost/tanah-dev"}), \
                patch.dict(sys.modules, {"pymysql": database}), \
                redirect_stdout(io.StringIO()):
            VALIDATOR.main()
        database.connect.assert_not_called()

    def test_parse_only_does_not_connect_even_with_an_explicit_target(self):
        database = MagicMock()
        with patch.object(sys, "argv", [
            "validate_lambda_parser.py", "--parse-only", "--db",
            "mysql://localhost/disposable_validation",
        ]), patch.dict(sys.modules, {"pymysql": database}), \
                redirect_stdout(io.StringIO()):
            VALIDATOR.main()
        database.connect.assert_not_called()

    def test_execution_uses_only_the_explicit_database(self):
        database = MagicMock()
        with patch.object(sys, "argv", [
            "validate_lambda_parser.py", "--db",
            "mysql://fixture@127.0.0.1:3306/disposable_validation",
        ]), patch.dict("os.environ", {"DB_URL": "mysql://localhost/tanah-dev"}), \
                patch.dict(sys.modules, {"pymysql": database}), \
                redirect_stdout(io.StringIO()):
            VALIDATOR.main()
        self.assertEqual(database.connect.call_count, 2)
        for call in database.connect.call_args_list:
            self.assertEqual(call.kwargs["database"], "disposable_validation")
            self.assertEqual(call.kwargs["host"], "127.0.0.1")
        self.assertGreater(database.connect.return_value.cursor.return_value.__enter__.return_value.execute.call_count, 6000)

    def test_explicit_execution_fails_when_the_database_driver_is_missing(self):
        with patch.object(sys, "argv", [
            "validate_lambda_parser.py", "--db",
            "mysql://localhost/disposable_validation",
        ]), patch.dict(sys.modules, {"pymysql": None}), \
                redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, "pymysql is required"):
                VALIDATOR.main()


class ParsedStatementGuardTests(unittest.TestCase):
    """Parsed statements must start with a real SQL keyword after comments."""

    def test_prose_statement_is_rejected(self):
        with self.assertRaises(ValueError):
            VALIDATOR.validate_parsed_statements("f.sql", ["release notes text"])

    def test_leading_comments_are_skipped_for_the_keyword_check(self):
        VALIDATOR.validate_parsed_statements(
            "f.sql",
            ["-- a note\nINSERT INTO t VALUES (1)", "/* head */ CREATE TABLE t (id INT)"],
        )

    def test_semicolon_inside_comment_leaks_prose_that_is_caught(self):
        # The scanner rejects the file first; this guards the parse path itself.
        stmts = VALIDATOR.parse_statements("# note; next\nSET x = 1;")
        with self.assertRaises(ValueError):
            VALIDATOR.validate_parsed_statements("f.sql", stmts)


if __name__ == "__main__":
    unittest.main()
