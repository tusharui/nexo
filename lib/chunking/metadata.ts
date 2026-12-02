import type { ExtractionSection } from "@/lib/extraction/types";
import type { SourceSpan, TextSpan } from "@/lib/chunking/types";

export function buildSourceSpans(
  text: string,
  sections: ExtractionSection[],
): SourceSpan[] {
  const spans: SourceSpan[] = [];
  let cursor = 0;

  for (const section of sections) {
    const candidates = [
      section.heading ? `${section.heading}\n${section.text}` : "",
      section.text,
      section.heading ?? "",
    ].filter((candidate) => candidate.length > 0);

    let match: TextSpan | undefined;
    for (const candidate of candidates) {
      const start = text.indexOf(candidate, cursor);
      if (start >= 0) {
        match = { start, end: start + candidate.length };
        break;
      }
    }

    if (!match) continue;
    spans.push({
      ...match,
      ...(section.pageNumber !== undefined ? { pageNumber: section.pageNumber } : {}),
      ...(section.heading !== undefined ? { sectionHeading: section.heading } : {}),
    });
    cursor = match.end;
  }

  return spans;
}

export function metadataForSpan(
  span: TextSpan,
  sourceSpans: SourceSpan[],
): { pageNumber?: number; sectionHeading?: string } {
  let best: SourceSpan | undefined;
  let bestOverlap = 0;

  for (const source of sourceSpans) {
    const overlap =
      Math.min(span.end, source.end) - Math.max(span.start, source.start);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = source;
    }
  }

  if (!best) return {};
  return {
    ...(best.pageNumber !== undefined ? { pageNumber: best.pageNumber } : {}),
    ...(best.sectionHeading !== undefined
      ? { sectionHeading: best.sectionHeading }
      : {}),
  };
}
