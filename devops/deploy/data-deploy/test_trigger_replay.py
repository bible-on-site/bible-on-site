"""Check trigger replay through the deployed SQL parser without AWS or MySQL."""

import importlib.util
import io
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import MagicMock, call, patch


ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "docs/aws/cloudformation/data-deploy/data-deploy-lambda.py"
MIGRATION = ROOT / "data/mysql/tanah_starter_revision_upgrade.sql"
NAME = "trg_starter_author_insert"
ACTION = "UPDATE tanah_starter_revision SET revision = revision + 1 WHERE id = 1"
EXISTING = ("tanah_author", "AFTER", "INSERT", ACTION)


def load_lambda():
    spec = importlib.util.spec_from_file_location(SOURCE.stem, SOURCE)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"boto3": MagicMock(), "pymysql": MagicMock()}):
        spec.loader.exec_module(module)
    return module


LAMBDA = load_lambda()


class TriggerReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sql = MIGRATION.read_text(encoding="utf-8")
        trigger = next(stmt for stmt in LAMBDA.parse_statements(sql) if NAME in stmt)
        cls.statement = "-- Keep the existing revision counter\n" + trigger

    def setUp(self):
        self.cursor = MagicMock()
        self.cursor.fetchone.return_value = EXISTING

    def test_missing_trigger_runs_original_create_once_after_scoped_lookup(self):
        self.cursor.fetchone.return_value = None
        LAMBDA.execute_statement(self.cursor, self.statement)
        lookup, create = self.cursor.execute.call_args_list
        sql, parameters = lookup.args
        self.assertIn("information_schema.triggers", sql.lower())
        self.assertIn("database()", sql.lower())
        self.assertEqual(parameters, (NAME,))
        self.assertEqual(create, call(self.statement))

    def test_drift_in_any_trigger_field_stops_deployment_without_ddl(self):
        for index, replacement in enumerate(("other_table", "BEFORE", "UPDATE", "SET @x = 1")):
            with self.subTest(field=index):
                self.cursor.reset_mock()
                row = list(EXISTING)
                row[index] = replacement
                self.cursor.fetchone.return_value = tuple(row)
                with self.assertRaises(ValueError):
                    LAMBDA.execute_statement(self.cursor, self.statement)
                self.cursor.execute.assert_called_once()
                self.cursor.fetchone.assert_called_once_with()

    def test_metadata_failure_does_not_fall_back_to_create(self):
        self.cursor.fetchone.side_effect = RuntimeError("metadata unavailable")
        with self.assertRaisesRegex(RuntimeError, "metadata unavailable"):
            LAMBDA.execute_statement(self.cursor, self.statement)
        self.cursor.execute.assert_called_once()

    def test_other_statements_pass_through_unchanged(self):
        for sql in (
            self.statement.replace("IF NOT EXISTS ", ""),
            "SELECT 'CREATE TRIGGER IF NOT EXISTS'",
        ):
            with self.subTest(sql=sql):
                self.cursor.reset_mock()
                LAMBDA.execute_statement(self.cursor, sql)
                self.cursor.execute.assert_called_once_with(sql)
                self.cursor.fetchone.assert_not_called()

    def test_handler_skips_matching_trigger_in_small_and_chunked_sql(self):
        for streaming, terminator in ((False, ";"), (True, ";"), (True, "")):
            with self.subTest(streaming=streaming, terminator=terminator):
                self.cursor.reset_mock()
                content = (self.statement + terminator).encode("utf-8")
                body = MagicMock()
                body.read.return_value = content
                body.iter_chunks.return_value = [content[:42], content[42:]]
                response = {
                    "Body": body,
                    "ContentLength": 11 * 1024 * 1024 if streaming else len(content),
                }
                LAMBDA.boto3.client.return_value.get_object.return_value = response
                connection = LAMBDA.pymysql.connect.return_value
                connection.cursor.return_value.__enter__.return_value = self.cursor
                event = {"sql_files": [MIGRATION.name], "db_url": "mysql://test@localhost/test"}
                with redirect_stdout(io.StringIO()):
                    result = LAMBDA.handler(event, None)
                self.assertEqual(result["statusCode"], 200)
                self.cursor.fetchone.assert_called_once_with()
                before, lookup, after = self.cursor.execute.call_args_list
                self.assertEqual(before, call("SET FOREIGN_KEY_CHECKS = 0"))
                self.assertEqual(lookup.args[1], (NAME,))
                self.assertEqual(after, call("SET FOREIGN_KEY_CHECKS = 1"))


if __name__ == "__main__":
    unittest.main()
