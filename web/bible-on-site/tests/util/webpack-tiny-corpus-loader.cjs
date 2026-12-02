// Webpack resolves the canonical path before pitching. Supply the fixture
// before it reads the corpus and keep the original file watchable for HMR.
module.exports.pitch = function tinyCorpusLoader() {
	this.addDependency(this.resourcePath);
	return '{"fixture":true}\n';
};
