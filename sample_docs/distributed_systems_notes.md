# Distributed Systems & Observability Notes

## Latency Budgets and Tail Latency
In multi-stage AI pipelines (query rewriting, embedding generation, hybrid retrieval, and LLM streaming), tail latency (p95/p99) dominates user perception. Streaming tokens over Server-Sent Events (SSE) reduces Time-To-First-Token (TTFT) by displaying retrieval citations before generation completes.

## Evaluation Driven Development
Evaluating RAG systems requires separating **Retrieval Quality** (Hit Rate@K, Mean Reciprocal Rank) from **Generation Quality** (Faithfulness to retrieved context, Answer Relevance). Automated LLM-as-a-Judge pipelines enable repeatable regression testing whenever chunking sizes or fusion weights change.
