import type { GenerationCitation } from "@/lib/generation/types";

export function normalizeCitationMarkers(
  answer: string,
  citations: GenerationCitation[],
): string {
  if (citations.length === 0) return answer;

  const replacements = new Map<string, string>();
  citations.forEach((citation, index) => {
    const oldIndex = /^SOURCE_(\d+)$/.exec(citation.sourceId)?.[1];
    if (!oldIndex) return;
    replacements.set(`[${oldIndex}]`, `[${index + 1}]`);
    replacements.set(`[SOURCE_${oldIndex}]`, `[${index + 1}]`);
  });

  return answer.replace(/\[(?:SOURCE_)?\d+\]/g, (marker) => replacements.get(marker) ?? marker);
}

export function citationSourceMap(
  citations: GenerationCitation[],
): Array<{ marker: string; citation: GenerationCitation }> {
  return citations.map((citation, index) => ({
    marker: `[${index + 1}]`,
    citation,
  }));
}
