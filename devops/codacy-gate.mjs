#!/usr/bin/env node
/**
 * Local gate for the recurring Codacy findings that have no Roslyn analyzer or
 * linter equivalent in this repo's toolchains — the C#-side patterns are
 * enforced by SonarAnalyzer.CSharp at build time (see app/Directory.Build.props
 * and the [*.cs] section of .editorconfig) and the Python-side ones by ruff
 * (ruff.toml); everything else lands here so it fails `pre-commit` instead of
 * first surfacing as post-push Codacy annotations.
 *
 * Covered Codacy patterns (message -> check):
 *   - "args/args_os should not be used for security operations" (*.rs):
 *     any std::env::args/args_os call site must carry an adjacent `nosemgrep`
 *     justification comment (same convention Semgrep honors on Codacy).
 *   - "The `RegExp` constructor was called with a non-literal value" /
 *     "RegExp() called with a `pattern` function argument" (JS/TS):
 *     RegExp()/new RegExp() whose first argument is not a literal.
 *   - "The string method replaceAll is not supported ... older browsers"
 *     (JS/TS): String.prototype.replaceAll is not transpiled; use a global
 *     regex replace.
 *   - #4288 round 3, "Found '$SPAWN' with '{shell: ...}'" (JS/TS): child-process spawn/exec
 *     calls whose inline options object carries a `shell` value other than
 *     literal false, unless the call carries an adjacent `nosemgrep`
 *     justification. Semgrep's source rule covers spawn/spawnSync; the gate
 *     also covers exec/execFile and their sync forms because `shell` opts
 *     those process launches into the same shell interpretation layer.
 *     Evidence: https://github.com/bible-on-site/bible-on-site/pull/4288#issuecomment-8010346077
 *   - XAML *Request="-1" / property-element Default="-1" (*.xaml): not a
 *     Codacy pattern — a functional trap. An explicitly assigned -1 counts
 *     as a *set* bound and collapses the element on Android/iOS (blank
 *     screen, e2e red); use {x:Static x:Double.PositiveInfinity}.
 *
 * Not gated: Codacy's "Use of unicode characters in a non unicode string"
 * (*.sql) is a SQL Server idiom — in MySQL a quoted literal already takes the
 * column charset (utf8mb4), and the N'...' national-charset introducer the
 * finding demands is a syntax error in COMMENT clauses (error 1064). The
 * pattern is an inherent false positive for this dialect.
 *
 * The pre-commit hook feeds the staged files as argv; each check only inspects
 * the extensions it understands. Exit code 1 if any finding is reported.
 *
 * Comments and string/regex contents are masked before matching so a pattern
 * can never fire inside a comment or literal. Template-literal ${...}
 * expressions are code, so they stay unmasked (nested literals inside them
 * are masked recursively).
 */
import { readFileSync } from "node:fs";

const files = process.argv.slice(2).map((f) => f.replace(/\\/g, "/"));

/** Findings collected across all files: { file, line, rule, detail }. */
const findings = [];

function report(file, offsetToLine, index, rule, detail) {
	findings.push({ file, line: offsetToLine(index), rule, detail });
}

/** Build an index->lineNumber (1-based) mapper for a source string. */
function lineMapper(src) {
	const starts = [0];
	for (let i = 0; i < src.length; i++) {
		if (src[i] === "\n") starts.push(i + 1);
	}
	return (index) => {
		let lo = 0;
		let hi = starts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (starts[mid] <= index) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
}

/**
 * Blank out comments and literal contents, preserving positions so offsets in
 * the masked text still map back to the original. `strings` lists the quote
 * characters that open literals; `'\\'` escapes are honored. Inside template
 * literals only the raw text is masked — `${...}` expressions stay visible to
 * the checks because they hold executable code (their own strings, comments
 * and nested templates are masked recursively).
 */
function maskNonCode(src, { lineComment, blockComment, strings, regexLiterals = false }) {
	const out = src.split("");
	const blank = (i) => {
		if (out[i] !== "\n" && out[i] !== "\r") out[i] = " ";
	};

	// Masks a '...'/"..." literal starting at i; returns the index past close.
	const scanQuoted = (i, quote) => {
		blank(i++);
		while (i < src.length) {
			if (src[i] === "\\") {
				blank(i++);
				if (i < src.length) blank(i++);
				continue;
			}
			if (src[i] === quote) {
				blank(i++);
				return i;
			}
			blank(i++);
		}
		return i;
	};

	const regexPrefixKeywords = new Set([
		"await",
		"case",
		"default",
		"delete",
		"do",
		"else",
		"extends",
		"in",
		"instanceof",
		"new",
		"of",
		"return",
		"throw",
		"typeof",
		"void",
		"yield",
	]);
	const controlKeywords = new Set(["catch", "for", "if", "switch", "while", "with"]);
	// Token-boundary scanning only needs a heuristic: non-ASCII characters are
	// treated as identifier text so Unicode identifiers scan without embedding
	// Unicode tables.
	const isDigit = (char) => char >= "0" && char <= "9";
	const isAsciiLetter = (char) => (char >= "a" && char <= "z") || (char >= "A" && char <= "Z");
	const isIdentifierStart = (char) =>
		char === "$" || char === "_" || isAsciiLetter(char) || char >= "\u0080";
	const isIdentifierPart = (char) => isIdentifierStart(char) || isDigit(char);
	const isWhitespace = (char) => char !== "" && char.trim() === "";
	const operandToken = { type: "operand" };
	const opensRegex = (token) => !token || token.type !== "operand";

	// Masks a valid /.../flags literal starting at start; returns the index past
	// any flags, or -1 when the slash is not a complete regex literal. Regex
	// literals cannot cross a line terminator, so failing that validation avoids
	// masking the rest of a file after JSX or another non-regex slash.
	const scanRegex = (start) => {
		let i = start + 1;
		let inClass = false;
		while (i < src.length) {
			if (src[i] === "\n" || src[i] === "\r") return -1;
			if (src[i] === "\\") {
				if (i + 1 >= src.length || src[i + 1] === "\n" || src[i + 1] === "\r") return -1;
				i += 2;
				continue;
			}
			if (src[i] === "[") inClass = true;
			else if (src[i] === "]") inClass = false;
			else if (src[i] === "/" && !inClass) {
				i++;
				while (i < src.length && isIdentifierPart(src[i])) i++;
				for (let j = start; j < i; j++) blank(j);
				return i;
			}
			i++;
		}
		return -1;
	};

	// JSX closing tags are not regex literals; recognize their tag-name shape so
	// a </div> or </> in TSX/JSX does not start a regex scan.
	const isJsxClosingTag = (slash) => {
		if (src[slash - 1] !== "<") return false;
		let i = slash + 1;
		if (src[i] === ">") return true;
		if (!isIdentifierStart(src[i] ?? "")) return false;
		i++;
		while (
			i < src.length &&
			(isIdentifierPart(src[i]) || src[i] === "." || src[i] === "-" || src[i] === ":")
		) {
			i++;
		}
		while (i < src.length && isWhitespace(src[i])) i++;
		return src[i] === ">";
	};

	// A self-closing JSX tag ends in a contiguous `/>`, but the same characters
	// can open a regex whose pattern starts with `>`. Only expression-like token
	// boundaries are JSX here; operators still allow the regex scan, except a
	// type-argument close before a TSX self-closing slash.
	const looksLikeJsxTypeArguments = (slash) => {
		let depth = 0;
		for (let i = slash - 1; i >= 0; i--) {
			if (out[i] === ">") depth++;
			else if (out[i] === "<") {
				depth--;
				if (depth !== 0) continue;
				if (!isIdentifierPart(out[i - 1] ?? "")) return false;
				let end = i - 1;
				while (end >= 0 && isIdentifierPart(out[end])) end--;
				const componentStart = out[end + 1] ?? "";
				return componentStart >= "A" && componentStart <= "Z";
			} else if (out[i] === ";" || out[i] === "{" || out[i] === "}") return false;
		}
		return false;
	};
	const isJsxSelfClosingTag = (slash, token) =>
		src[slash + 1] === ">" &&
		(token?.type === "operand" ||
			token?.value === "block-close" ||
			(token?.value === ">" && looksLikeJsxTypeArguments(slash)));

	const statementBraceKeywords = new Set(["else", "do", "try", "finally", "control-close", "block-close"]);
	// A brace closes as an operand when it opened in expression position (an
	// object literal or arrow body); otherwise it closes a statement
	// block, after which a regex may start a new statement.
	const braceOpensOperand = (token) => {
		if (!token || token.type === "operand" || token.type === "control") return false;
		if (token.type === "keyword") return !statementBraceKeywords.has(token.value);
		return token.type === "operator" && token.value !== ";";
	};

	const scanPlainToken = (i, previousToken, controlParens, braceOperands) => {
		if (isWhitespace(src[i])) return { next: i + 1, token: previousToken };
		if (isIdentifierStart(src[i])) {
			let end = i + 1;
			while (end < src.length && isIdentifierPart(src[end])) end++;
			const value = src.slice(i, end);
			const dotted = previousToken?.type === "operator" && previousToken.value === ".";
			const type = dotted
				? "operand"
				: controlKeywords.has(value)
					? "control"
					: regexPrefixKeywords.has(value)
						? "keyword"
						: "operand";
			return { next: end, token: { type, value } };
		}
		if (isDigit(src[i]) || (src[i] === "." && isDigit(src[i + 1] ?? ""))) {
			let end = i + 1;
			while (end < src.length && (isIdentifierPart(src[end]) || src[end] === ".")) end++;
			return { next: end, token: operandToken };
		}
		const pair = src.slice(i, i + 2);
		if (pair === "=>") return { next: i + 2, token: { type: "operator", value: pair } };
		if (isJsxSelfClosingTag(i, previousToken)) return { next: i + 2, token: operandToken };
		if (src[i] === "(") {
			controlParens.push(previousToken?.type === "control");
			return { next: i + 1, token: { type: "operator", value: src[i] } };
		}
		if (src[i] === ")") {
			const closesControlHead = controlParens.pop() === true;
			return {
				next: i + 1,
				token: closesControlHead ? { type: "keyword", value: "control-close" } : operandToken,
			};
		}
		if (src[i] === "{") {
			braceOperands.push(braceOpensOperand(previousToken));
			return { next: i + 1, token: { type: "operator", value: src[i] } };
		}
		if (src[i] === "}") {
			const closesOperand = braceOperands.pop() === true;
			return {
				next: i + 1,
				token: closesOperand ? operandToken : { type: "keyword", value: "block-close" },
			};
		}
		if (src[i] === "!" && previousToken?.type === "operand" && src[i + 1] !== "=") {
			return { next: i + 1, token: operandToken };
		}
		if (pair === "++" || pair === "--" || src[i] === "]") {
			return { next: i + (pair === "++" || pair === "--" ? 2 : 1), token: operandToken };
		}
		return { next: i + 1, token: { type: "operator", value: src[i] } };
	};

	const scanTemplate = (i) => {
		blank(i++); // opening backtick
		while (i < src.length) {
			if (src[i] === "\\") {
				blank(i++);
				if (i < src.length) blank(i++);
				continue;
			}
			if (src[i] === "`") {
				blank(i++);
				return i;
			}
			if (src[i] === "$" && src[i + 1] === "{") {
				i += 2; // ${ stays unmasked — it is executable code
				let depth = 1;
				let expressionToken = { type: "operator", value: "${" };
				const expressionControlParens = [];
				const expressionBraceOperands = [];
				while (i < src.length && depth > 0) {
					const two = src.slice(i, i + 2);
					if (lineComment && two === lineComment) {
						while (i < src.length && src[i] !== "\n") blank(i++);
						continue;
					}
					if (blockComment && two === blockComment[0]) {
						blank(i++);
						blank(i++);
						while (i < src.length && src.slice(i, i + 2) !== blockComment[1]) blank(i++);
						blank(i++);
						blank(i++);
						continue;
					}
					if (src[i] === "'" || src[i] === '"') {
						i = scanQuoted(i, src[i]);
						expressionToken = operandToken;
						continue;
					}
					if (src[i] === "`") {
						i = scanTemplate(i);
						expressionToken = operandToken;
						continue;
					}
					if (
						regexLiterals &&
						src[i] === "/" &&
						opensRegex(expressionToken) &&
						!isJsxClosingTag(i) &&
						!isJsxSelfClosingTag(i, expressionToken)
					) {
						const regexEnd = scanRegex(i);
						if (regexEnd !== -1) {
							i = regexEnd;
							expressionToken = operandToken;
							continue;
						}
					}
					if (src[i] === "{") {
						depth++;
						expressionBraceOperands.push(braceOpensOperand(expressionToken));
						expressionToken = { type: "operator", value: "{" };
						i++;
						continue;
					}
					if (src[i] === "}") {
						depth--;
						if (depth === 0) {
							i++;
							break;
						}
						expressionToken =
							expressionBraceOperands.pop() === true
								? operandToken
								: { type: "keyword", value: "block-close" };
						i++;
						continue;
					}
					const scanned = scanPlainToken(
						i,
						expressionToken,
						expressionControlParens,
						expressionBraceOperands,
					);
					expressionToken = scanned.token;
					i = scanned.next;
				}
				continue;
			}
			blank(i++);
		}
		return i;
	};

	let i = 0;
	let token = null;
	const controlParens = [];
	const braceOperands = [];
	while (i < src.length) {
		const two = src.slice(i, i + 2);
		if (lineComment && two === lineComment) {
			while (i < src.length && src[i] !== "\n") blank(i++);
			continue;
		}
		if (blockComment && two === blockComment[0]) {
			blank(i++);
			blank(i++);
			while (i < src.length && src.slice(i, i + 2) !== blockComment[1]) blank(i++);
			blank(i++);
			blank(i++);
			continue;
		}
		if (strings.includes(src[i])) {
			i = src[i] === "`" ? scanTemplate(i) : scanQuoted(i, src[i]);
			token = operandToken;
			continue;
		}
		if (
			regexLiterals &&
			src[i] === "/" &&
			opensRegex(token) &&
			!isJsxClosingTag(i) &&
			!isJsxSelfClosingTag(i, token)
		) {
			const regexEnd = scanRegex(i);
			if (regexEnd !== -1) {
				i = regexEnd;
				token = operandToken;
				continue;
			}
		}
		const scanned = scanPlainToken(i, token, controlParens, braceOperands);
		token = scanned.token;
		i = scanned.next;
	}
	return out.join("");
}

/** std::env::args[_os] must carry an adjacent nosemgrep justification. */
function checkRustArgs(file, src) {
	const masked = maskNonCode(src, {
		lineComment: "//",
		blockComment: ["/*", "*/"],
		strings: ['"'],
	});
	const toLine = lineMapper(src);
	const rawLines = src.split("\n");
	for (const match of masked.matchAll(/\b(?:std::)?env::args(?:_os)?\b/g)) {
		const line = toLine(match.index);
		const here = rawLines[line - 1];
		const above = line > 1 ? rawLines[line - 2] : "";
		if (here.includes("nosemgrep") || above.includes("nosemgrep")) continue;
		report(
			file,
			toLine,
			match.index,
			"rust-env-args",
			"std::env::args/args_os must not feed security-relevant decisions — pass the value explicitly (Codacy: \"args should not be used for security operations\")",
		);
	}
}

/**
 * JS/TS masked-code checks. `lang` tweaks the masker (TS/JS share syntax here).
 */
function maskedJs(src) {
	return maskNonCode(src, {
		lineComment: "//",
		blockComment: ["/*", "*/"],
		strings: ['"', "'", "`"],
		regexLiterals: true,
	});
}

/** .replaceAll( is flagged for missing transpilation on older browsers. */
function checkReplaceAll(file, src, masked) {
	const toLine = lineMapper(src);
	for (const match of masked.matchAll(/\.replaceAll\s*\(/g)) {
		report(
			file,
			toLine,
			match.index,
			"no-replaceall",
			"String.prototype.replaceAll is not transpiled — use .replace(/pattern/g, ...) (Codacy: \"replaceAll is not supported ... older browser versions\")",
		);
	}
}

/** RegExp()/new RegExp() with a non-literal first argument (ReDoS vector). */
function checkNonLiteralRegExp(file, src, masked) {
	const toLine = lineMapper(src);
	for (const match of masked.matchAll(/\bRegExp\s*\(/g)) {
		// Skip member accesses (foo.RegExp() — not the constructor function).
		if (match.index > 0 && masked[match.index - 1] === ".") continue;
		// Find the first argument in the ORIGINAL text (strings are masked out,
		// so a quoted first arg reads as whitespace there).
		let j = match.index + match[0].length;
		while (j < src.length && /\s/.test(src[j])) j++;
		const c = src[j];
		if (c === "'" || c === '"') continue; // plain string literal pattern
		if (c === "/") continue; // regex literal pattern
		if (c === "`") {
			// Template literal: flagged only when it interpolates ${...}.
			const end = src.indexOf("`", j + 1);
			if (end !== -1 && !src.slice(j + 1, end).includes("${")) continue;
		}
		report(
			file,
			toLine,
			match.index,
			"non-literal-regexp",
			"RegExp() called with a non-literal pattern (ReDoS vector) — inline a literal regex (Codacy: \"The `RegExp` constructor was called with a non-literal value\")",
		);
	}
}

/** Find the offset past the closer balancing openIndex in already-masked code. */
function balancedEnd(masked, openIndex, opener, closer) {
	let depth = 0;
	for (let i = openIndex; i < masked.length; i++) {
		if (masked[i] === opener) depth++;
		else if (masked[i] === closer) {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** Locate comma-separated spans outside nested delimiters in masked code. */
function splitTopLevelCommaSpans(text) {
	const spans = [];
	let start = 0;
	let parens = 0;
	let braces = 0;
	let brackets = 0;
	for (let i = 0; i < text.length; i++) {
		switch (text[i]) {
			case "(":
				parens++;
				break;
			case ")":
				parens--;
				break;
			case "{":
				braces++;
				break;
			case "}":
				braces--;
				break;
			case "[":
				brackets++;
				break;
			case "]":
				brackets--;
				break;
			case ",":
				if (parens === 0 && braces === 0 && brackets === 0) {
					spans.push({ start, end: i });
					start = i + 1;
				}
				break;
		}
	}
	spans.push({ start, end: text.length });
	return spans;
}

/**
 * True when an inline object literal carries a shell property Semgrep would
 * match. The upstream rule excludes only literal `shell: false`; bindings,
 * comparisons and shell paths are all launching-policy input and are flagged.
 */
function hasUnsafeShellProperty(maskedObjectLiteral, originalObjectLiteral) {
	const maskedTrimmed = maskedObjectLiteral.trim();
	if (!maskedTrimmed.startsWith("{") || !maskedTrimmed.endsWith("}")) return false;
	const originalTrimmed = originalObjectLiteral.trim();
	if (!originalTrimmed.startsWith("{") || !originalTrimmed.endsWith("}")) return false;
	const maskedInner = maskedTrimmed.slice(1, -1);
	const originalInner = originalTrimmed.slice(1, -1);
	for (const span of splitTopLevelCommaSpans(maskedInner)) {
		const maskedProperty = maskedInner.slice(span.start, span.end);
		const originalProperty = originalInner.slice(span.start, span.end);
		if (/^\s*shell\s*$/.test(maskedProperty)) return true;
		const match = originalProperty.match(/^\s*(?:shell|(["'])shell\1)\s*:\s*([\s\S]*)$/);
		if (match && match[2].trim() !== "false") return true;
	}
	return false;
}

/**
 * child_process spawn/exec-family calls with a shell-enabled inline options
 * object. This is a textual parity gate for Semgrep's spawn-shell-true rule,
 * not a JS parser: balanced delimiters are reliable here because comments and
 * literal contents have already been blanked by maskedJs().
 */
function checkShellSpawn(file, src, masked) {
	const toLine = lineMapper(src);
	const rawLines = src.split("\n");
	const callRe =
		/(?<![\w$])(?:[A-Za-z_$][\w$]*\??\.)?(spawnSync|spawn|execFileSync|execFile|execSync|exec)\s*\(/g;
	for (const match of masked.matchAll(callRe)) {
		const line = toLine(match.index);
		const here = rawLines[line - 1];
		const above = line > 1 ? rawLines[line - 2] : "";
		if (here.includes("nosemgrep") || above.includes("nosemgrep")) continue;
		const openIndex = match.index + match[0].length - 1;
		const closeIndex = balancedEnd(masked, openIndex, "(", ")");
		if (closeIndex === -1) continue;
		const maskedArgs = masked.slice(openIndex + 1, closeIndex);
		const originalArgs = src.slice(openIndex + 1, closeIndex);
		// The command is never the options object. spawn/execFile may omit the
		// argv array, so inspect every later inline object argument.
		const unsafeShell = splitTopLevelCommaSpans(maskedArgs)
			.slice(1)
			.some((span) =>
				hasUnsafeShellProperty(
					maskedArgs.slice(span.start, span.end),
					originalArgs.slice(span.start, span.end),
				),
			);
		if (!unsafeShell) continue;
		const detail =
			match[1] === "exec" || match[1] === "execSync"
				? "`exec`/`execSync` already launch through a shell — use execFile/spawn with an executable plus argv array (Codacy: \"Found '$SPAWN' with '{shell: ...}'\")"
				: "child-process launch enables shell interpretation — omit `shell` or use literal `shell: false` with an executable plus argv array (Codacy: \"Found '$SPAWN' with '{shell: ...}'\")";
		report(file, toLine, match.index, "child-process-shell", detail);
	}
}

/**
 * XAML *Request properties assigned -1. In MAUI an explicitly assigned -1
 * counts as a *set* bound, not "unset" — Width/Height/Min/Max*Request
 * collapses the element to nothing on Android/iOS (whole screen rendered
 * blank; PR #2775's Windows column caps hit this exactly). Use
 * `{x:Static x:Double.PositiveInfinity}` for "uncapped" defaults.
 */
function checkXamlRequestSentinel(file, src) {
	// Blank XML comments in place — a `*Request="-1"` mention inside one must
	// not flag. Attribute values are the subject of the check, so there is no
	// string masking.
	const masked = src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\r\n]/g, " "));
	const toLine = lineMapper(src);
	const detail =
		'explicit "-1" on a *Request property collapses the element on mobile — use {x:Static x:Double.PositiveInfinity} for "uncapped" (#2766)';
	for (const match of masked.matchAll(
		/\b(?:(?:Minimum|Maximum)?(?:Width|Height)Request)\s*=\s*"\s*-\s*1/g,
	)) {
		report(file, toLine, match.index, "xaml-neg-request", detail);
	}
	for (const match of masked.matchAll(
		/<\w+\.(?:(?:Minimum|Maximum)?(?:Width|Height)Request)>[\s\S]*?<\/\w+\.(?:(?:Minimum|Maximum)?(?:Width|Height)Request)>/g,
	)) {
		const di = match[0].indexOf('Default="-1"');
		if (di !== -1) report(file, toLine, match.index + di, "xaml-neg-request", detail);
	}
}

const RUST_RE = /\.rs$/;
const JS_RE = /\.(?:m?[jt]sx?|c[jt]s)$/;
const XAML_RE = /\.xaml$/;

for (const file of files) {
	let src;
	try {
		src = readFileSync(file, "utf8");
	} catch {
		continue; // staged file removed between hook launch and read
	}
	if (RUST_RE.test(file)) checkRustArgs(file, src);
	if (JS_RE.test(file)) {
		const masked = maskedJs(src);
		checkReplaceAll(file, src, masked);
		checkNonLiteralRegExp(file, src, masked);
		checkShellSpawn(file, src, masked);
	}
	if (XAML_RE.test(file)) checkXamlRequestSentinel(file, src);
}

if (findings.length > 0) {
	for (const f of findings) {
		console.error(`codacy-gate ${f.rule}: ${f.file}:${f.line}: ${f.detail}`);
	}
	console.error(`codacy-gate: ${findings.length} finding(s)`);
	process.exit(1);
}
