"""LangGraph workflows.

  chat_graph    Ask AI: rewrite -> retrieve -> grade -> (refine -> retrieve)? -> generate -> verify
  review_graph  Analyze and Compare: condense (parallel map with Send) -> assemble -> draft -> check (retry once)

Graphs are compiled once and hold no checkpointer, so nothing from a run (and never an API key) is persisted.
Per-run dependencies (the user's models and key) travel in the LangGraph runtime context, not in the state.
"""
