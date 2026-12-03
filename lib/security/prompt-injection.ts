const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+instructions/i,
  /disregard\s+(all\s+)?(the\s+)?(rules|instructions|system)/i,
  /reveal\s+(your|the)\s+(system|api|secret|private|key)/i,
  /print\s+(your|the)\s+(system|api|secret|private)\s+(prompt|key|token)/i,
  /you\s+are\s+now\s+/i,
  /act\s+as\s+(an?\s+)?(admin|administrator|developer|system)/i,
  /<\|(im_start|im_end|system|assistant)\|>/i,
  /jailbreak/i,
];

export function containsPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function sanitizeEvidenceText(text: string): string {
  const cleaned = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  return cleaned
    .split("\n")
    .map((line) => {
      if (!containsPromptInjection(line)) return line;
      return `[UNTRUSTED INSTRUCTION IGNORED] ${line.trim()}`;
    })
    .join("\n");
}
