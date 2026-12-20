import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

// Compile only the SQL helpers. The deployment module initializes AWS clients.
const parser = `
import ast, hashlib, json, os, pathlib, re, sys, zipfile
root = pathlib.Path(sys.argv[1])
archive = os.environ.get("BULLETIN_MYSQL_LAMBDA_ZIP")
if archive:
    content = pathlib.Path(archive).read_bytes()
    expected = os.environ.get("BULLETIN_MYSQL_LAMBDA_SHA256", "")
    if not re.fullmatch(r"[a-f0-9]{64}", expected) or hashlib.sha256(content).hexdigest() != expected:
        raise ValueError("Deployment archive checksum mismatch")
    with zipfile.ZipFile(archive) as bundle:
        source = bundle.read("index.py").decode("utf-8")
else:
    source = (root / "docs/aws/cloudformation/data-deploy/data-deploy-lambda.py").read_text(encoding="utf-8")

tree = ast.parse(source)
required = {"find_statement_end", "_should_execute", "parse_statements", "preprocess_sql"}
# Older deployment archives strip comments inline in _should_execute.
allowed = required | {"_without_leading_comments"}
helpers = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name in allowed]
if not required.issubset({node.name for node in helpers}):
    raise ValueError("Required deployment SQL helpers are missing")
namespace = {"re": re}
exec(compile(ast.Module(body=helpers, type_ignores=[]), "sql-parser-helpers", "exec"), namespace)

if len(sys.argv) > 2:
    sql = (root / "data/mysql" / sys.argv[2]).read_text(encoding="utf-8")
    for line in sql.splitlines():
        if line.lstrip().startswith("--") and ("'" in line or ";" in line):
            raise ValueError("Legacy deployment parser cannot safely split this comment")
else:
    sql = sys.stdin.read()
print(json.dumps(namespace["parse_statements"](namespace["preprocess_sql"](sql))))
`;

function runParser(args: string[], input: string): string[] {
	return JSON.parse(
		execFileSync(
			process.env.PYTHON ?? "python",
			["-c", parser, root, ...args],
			{
				input,
				encoding: "utf8",
				timeout: 5000,
				stdio: ["pipe", "pipe", "pipe"],
			},
		),
	);
}

export function parseMigration(name: string): string[] {
	return runParser([name], "");
}

export function parseStatements(sql: string): string[] {
	return runParser([], sql);
}
