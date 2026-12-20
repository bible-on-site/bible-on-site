import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

// Keep the deployment archive checksum gate in the parser path. The AST extraction
// runs only parser functions, never Lambda imports, AWS clients, or handler code.
// The entry points stay explicit while their transitive function dependencies are
// discovered from AST name loads.
const parserCode = `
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
functions = {
    node.name: node
    for node in tree.body
    if isinstance(node, ast.FunctionDef)
}
missing = required - functions.keys()
if missing:
    raise ValueError(f"Required deployment SQL helpers are missing: {sorted(missing)}")
selected = set()
pending = list(required)
while pending:
    name = pending.pop()
    if name in selected:
        continue
    selected.add(name)
    pending.extend(
        child.id
        for child in ast.walk(functions[name])
        if isinstance(child, ast.Name)
        and isinstance(child.ctx, ast.Load)
        and child.id in functions
        and child.id not in selected
    )
helpers = [
    node
    for node in tree.body
    if isinstance(node, ast.FunctionDef) and node.name in selected
]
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

function parserStatements(args: string[], input?: string): string[] {
	return JSON.parse(
		execFileSync(process.env.PYTHON ?? "python", ["-c", parserCode, ...args], {
			input,
			encoding: "utf8",
			timeout: 5000,
			stdio: ["pipe", "pipe", "pipe"],
		}),
	) as string[];
}

/** Parse a repository migration through the real deployment parser, without AWS. */
export function parseDeploymentMigration(name: string): string[] {
	return parserStatements([root, name]);
}

/** Parse generated SQL through the same isolated deployment parser. */
export function parseDeploymentSql(sql: string): string[] {
	return parserStatements([root], sql);
}
