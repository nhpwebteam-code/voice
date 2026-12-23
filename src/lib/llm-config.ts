// Single LLM configuration file for /api/analyze.
// Update baseUrl/model here to switch models or swap to a hosted LLM later.
export const LLM_CONFIG = {
  baseUrl: "http://localhost:11434",
  model: "qwen3:4b",
  stream: false,
  think: false,
  temperature: 0.2,
  numCtx: 8192,
  keepAlive: "30m",
  minSentencesPerChunk: 5,
  maxSentencesPerChunk: 8,
  contextLinesCount: 3,
} as const;
