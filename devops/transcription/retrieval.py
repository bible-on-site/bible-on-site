"""Local BM25 retrieval for Hebrew words and overlapping character trigrams."""

from collections.abc import Iterable, Iterator

from .text import comparison_text


def windows(text: str, size: int) -> Iterator[str]:
    """Keep short lines intact and cover long ones with overlapping word windows."""
    words = text.split()
    if not words:
        return
    for position in range(0, len(words), size - 8):
        # End on a full window so the last few words retain their context.
        start = max(0, min(position, len(words) - size))
        yield " ".join(words[start:start + size])
        if start + size >= len(words):
            break


class Index:
    """Keep an independent candidate budget for each collection in a lesson batch."""

    def __init__(self, records: Iterable[tuple[str, str]]) -> None:
        """Index only reference texts, retaining the exact source label for review."""
        try:
            import tantivy
        except ImportError as error:
            raise RuntimeError("Install Tantivy from requirements-lesson.txt for quotation search.") from error

        self.engine = tantivy
        schema = tantivy.SchemaBuilder()
        schema.add_text_field("words", stored=True, index_option="freq")
        schema.add_text_field("grams", tokenizer_name="trigrams", index_option="freq")
        schema.add_bytes_field("reference", stored=True)
        self.schema = schema.build()
        index = tantivy.Index(self.schema)
        tokenizer = tantivy.Tokenizer.ngram(min_gram=3, max_gram=3)
        self.analyzer = tantivy.TextAnalyzerBuilder(tokenizer).build()
        index.register_tokenizer("trigrams", self.analyzer)
        writer = index.writer(heap_size=48_000_000, num_threads=1)
        for phrase, reference in records:
            doc = tantivy.Document()
            doc.add_text("words", phrase)
            doc.add_text("grams", phrase)
            doc.add_bytes("reference", reference.encode("utf-8"))
            writer.add_document(doc)
        writer.commit()
        writer.wait_merging_threads()
        index.reload()
        self.searcher = index.searcher()

    def search(self, heard: str) -> Iterator[tuple[str, str]]:
        """Use literal terms only. Speech never goes through a query language."""
        text = comparison_text(heard)
        words = dict.fromkeys(word for word in text.split() if len(word) >= 3)
        grams = dict.fromkeys(self.analyzer.analyze(text))
        if not (words or grams):
            return
        query = self.engine.Query
        clauses = [
            (self.engine.Occur.Should, query.term_query(self.schema, field, term, index_option="freq"))
            for field, terms in (("words", words), ("grams", grams)) for term in terms
        ]
        for _, address in self.searcher.search(query.boolean_query(clauses), limit=32).hits:
            doc = self.searcher.doc(address)
            yield doc.get_first("words"), doc.get_first("reference").decode("utf-8")
