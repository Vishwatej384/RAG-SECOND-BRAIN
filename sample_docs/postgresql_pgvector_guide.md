# PostgreSQL + pgvector Tuning Guide

## HNSW vs IVFFlat Indexes
pgvector supports two approximate nearest neighbor (ANN) indexes:
- **HNSW (Hierarchical Navigable Small World)**: Builds a multi-layer proximity graph. Requires no training step, handles incremental inserts gracefully, and delivers superior recall-vs-latency tradeoffs (`m = 16`, `ef_construction = 64`).
- **IVFFlat**: Partitions vectors into Voronoi cells via k-means clustering. Faster build times on static datasets, but recall degrades if data distribution shifts without re-clustering.

## Combining pgvector with Full-Text Search
Storing both `VECTOR(768)` and `TSVECTOR` columns in the same `document_chunks` table eliminates the operational complexity of syncing a separate vector database with Elasticsearch. Queries can filter by collection, tags, and document metadata in a single ACID transaction.
