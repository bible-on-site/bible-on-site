// Keeps bundling tests fast without bypassing module resolution: webpack still
// resolves the canonical corpus path, then this loader supplies irrelevant
// fixture bytes instead of parsing the tracked tens-of-megabytes corpus.
module.exports = function tinyCorpusLoader() {
	return '{"fixture":true}\n';
};
