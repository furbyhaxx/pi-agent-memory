const JSON_PROMPT_ESCAPE_MAP: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

const MEMORY_RUNTIME_ESCAPE_MAP: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
};

export function safePromptJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/[<>&\u2028\u2029]/g, (char) => JSON_PROMPT_ESCAPE_MAP[char] ?? char);
}

export function escapeMemoryRuntimeText(value: string): string {
  return value.replace(/[<>&]/g, (char) => MEMORY_RUNTIME_ESCAPE_MAP[char] ?? char);
}
