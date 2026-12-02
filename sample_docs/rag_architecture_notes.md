# Production RAG Architecture Notes

## Hybrid Retrieval & Reciprocal Rank Fusion (RRF)
Pure dense vector search excels at semantic paraphrases and conceptual similarity, but it frequently misses exact identifiers, error codes, acronyms, and proper nouns. Conversely, sparse lexical retrieval (BM25 / PostgreSQL `ts_rank_cd`) excels at exact keyword matching but fails on synonyms.

Reciprocal Rank Fusion (RRF) merges ranked lists without requiring score calibration:
`RRF_score(d) = sum(w_i / (k + rank_i(d)))` where `k = 60` dampens outlier ranks.

## Contextual Retrieval
Prepending document titles and active section headings to each chunk before generating embeddings preserves global context that would otherwise be lost when a paragraph is split away from its header.

## HyDE (Hypothetical Document Embeddings)
For ambiguous or underspecified user queries, generating a concise hypothetical passage via the LLM and embedding that passage aligns the query vector with the document embedding manifold, boosting Recall@K on complex technical questions.
