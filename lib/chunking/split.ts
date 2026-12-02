import type { ChunkingConfig, LengthFn, TextSpan } from "@/lib/chunking/types";

export function isMeaningfulText(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function findProtectedRanges(text: string): TextSpan[] {
  const ranges: TextSpan[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let fence: string | null = null;
  let fenceStart = 0;
  let tableStart = -1;

  for (const line of lines) {
    const lineEnd = offset + line.length;
    const fenceMatch = /^[ \t]*(`{3,}|~{3,})/.exec(line);

    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      if (fence === null) {
        fence = marker;
        fenceStart = offset;
      } else if (marker[0] === fence[0] && marker.length >= fence.length) {
        ranges.push({ start: fenceStart, end: lineEnd });
        fence = null;
      }
    } else if (fence === null) {
      if (/^\s*\|/.test(line)) {
        if (tableStart < 0) tableStart = offset;
      } else if (tableStart >= 0) {
        ranges.push({ start: tableStart, end: offset });
        tableStart = -1;
      }
    }

    offset = lineEnd + 1;
  }

  if (fence !== null) ranges.push({ start: fenceStart, end: text.length });
  if (tableStart >= 0) ranges.push({ start: tableStart, end: text.length });

  return ranges.sort((a, b) => a.start - b.start);
}

function isProtected(position: number, ranges: TextSpan[]): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const range = ranges[middle];
    if (!range) break;
    if (position < range.start) high = middle - 1;
    else if (position >= range.end) low = middle + 1;
    else return true;
  }
  return false;
}

function headingBoundaries(text: string, protectedRanges: TextSpan[]): number[] {
  const boundaries = new Set<number>([0, text.length]);
  const heading = /^#{1,6}[ \t]+/gm;
  let match: RegExpExecArray | null;
  while ((match = heading.exec(text)) !== null) {
    if (match.index > 0 && !isProtected(match.index, protectedRanges)) {
      boundaries.add(match.index);
    }
  }
  return [...boundaries].sort((a, b) => a - b);
}

function splitBySeparator(
  text: string,
  span: TextSpan,
  separator: string,
  protectedRanges: TextSpan[],
): TextSpan[] {
  const pieces: TextSpan[] = [];
  let cursor = span.start;
  let pieceStart = span.start;

  while (cursor < span.end) {
    const index = text.indexOf(separator, cursor);
    if (index < 0 || index >= span.end) break;
    if (!isProtected(index, protectedRanges)) {
      const end = index + separator.length;
      pieces.push({ start: pieceStart, end });
      pieceStart = end;
    }
    cursor = index + Math.max(separator.length, 1);
  }

  if (pieceStart < span.end) {
    pieces.push({ start: pieceStart, end: span.end });
  }
  return pieces;
}

function combinePieces(
  text: string,
  pieces: TextSpan[],
  config: ChunkingConfig,
  lengthFn: LengthFn,
): TextSpan[] {
  const groups: TextSpan[] = [];
  let start = pieces[0]?.start ?? 0;
  let end = pieces[0]?.end ?? 0;

  for (let index = 1; index < pieces.length; index += 1) {
    const piece = pieces[index];
    if (!piece) continue;
    if (lengthFn(text.slice(start, piece.end)) <= config.chunkSize) {
      end = piece.end;
    } else {
      groups.push({ start, end });
      start = piece.start;
      end = piece.end;
    }
  }

  groups.push({ start, end });
  return groups;
}

function characterSpans(
  text: string,
  span: TextSpan,
  config: ChunkingConfig,
  lengthFn: LengthFn,
): TextSpan[] {
  const spans: TextSpan[] = [];
  let start = span.start;

  while (start < span.end) {
    const remaining = span.end - start;
    let low = 1;
    let high = Math.min(config.chunkSize, remaining);
    let best = 1;

    while (low <= high) {
      const middle = (low + high) >>> 1;
      if (lengthFn(text.slice(start, start + middle)) <= config.chunkSize) {
        best = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    const end = start + best;
    spans.push({ start, end });
    start = end;
  }

  return spans;
}

function splitSegment(
  text: string,
  span: TextSpan,
  separatorIndex: number,
  config: ChunkingConfig,
  lengthFn: LengthFn,
  protectedRanges: TextSpan[],
): TextSpan[] {
  const length = lengthFn(text.slice(span.start, span.end));
  if (length <= config.chunkSize) return [span];

  const separator = config.separators[separatorIndex];
  if (separator === undefined) {
    return characterSpans(text, span, config, lengthFn);
  }

  const pieces = splitBySeparator(text, span, separator, protectedRanges);
  if (pieces.length <= 1) {
    return splitSegment(
      text,
      span,
      separatorIndex + 1,
      config,
      lengthFn,
      protectedRanges,
    );
  }

  const result: TextSpan[] = [];
  for (const group of combinePieces(text, pieces, config, lengthFn)) {
    if (lengthFn(text.slice(group.start, group.end)) > config.chunkSize) {
      result.push(
        ...splitSegment(
          text,
          group,
          separatorIndex + 1,
          config,
          lengthFn,
          protectedRanges,
        ),
      );
    } else {
      result.push(group);
    }
  }
  return result;
}

function mergeSmallSpans(
  text: string,
  spans: TextSpan[],
  config: ChunkingConfig,
  lengthFn: LengthFn,
): TextSpan[] {
  const merged: TextSpan[] = [];

  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      span.start === previous.end &&
      lengthFn(text.slice(span.start, span.end)) < config.minChunkSize &&
      lengthFn(text.slice(previous.start, span.end)) <= config.chunkSize
    ) {
      previous.end = span.end;
    } else {
      merged.push({ ...span });
    }
  }

  return merged;
}

function alignOverlapStart(
  text: string,
  desired: number,
  chunkStart: number,
  separators: string[],
  protectedRanges: TextSpan[],
): number {
  for (const separator of separators) {
    const candidate = text.lastIndexOf(separator, chunkStart);
    if (
      candidate >= desired &&
      candidate + separator.length <= chunkStart &&
      !isProtected(candidate, protectedRanges)
    ) {
      return candidate + separator.length;
    }
  }
  return desired;
}

function applyOverlap(
  text: string,
  spans: TextSpan[],
  config: ChunkingConfig,
  lengthFn: LengthFn,
  protectedRanges: TextSpan[],
): TextSpan[] {
  return spans.map((span, index) => {
    if (index === 0) return span;

    const previous = spans[index - 1];
    if (!previous) return span;

    const maxLength = config.chunkSize - lengthFn(text.slice(span.start, span.end));
    if (maxLength <= 0) return span;

    let start = Math.min(
      span.start,
      Math.max(previous.end - config.chunkOverlap, span.end - config.chunkSize),
    );
    start = Math.max(start, span.end - config.chunkSize);
    start = alignOverlapStart(
      text,
      start,
      span.start,
      config.separators,
      protectedRanges,
    );
    start = Math.max(start, span.end - config.chunkSize);
    start = Math.min(start, span.start);

    if (start >= span.end) return span;
    if (text.slice(start, span.end) === text.slice(span.start, span.end)) {
      return span;
    }
    return { start, end: span.end };
  });
}

export function splitTextIntoSpans(
  text: string,
  config: ChunkingConfig,
  lengthFn: LengthFn,
): TextSpan[] {
  const protectedRanges = findProtectedRanges(text);
  const boundaries = headingBoundaries(text, protectedRanges);
  const pieces: TextSpan[] = [];

  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index] ?? 0;
    const end = boundaries[index + 1] ?? text.length;
    if (start >= end) continue;
    const block = { start, end };
    if (lengthFn(text.slice(start, end)) <= config.chunkSize) {
      pieces.push(block);
    } else {
      pieces.push(
        ...splitSegment(text, block, 0, config, lengthFn, protectedRanges),
      );
    }
  }

  const meaningful = pieces.filter((span) =>
    isMeaningfulText(text.slice(span.start, span.end)),
  );
  const merged = mergeSmallSpans(text, meaningful, config, lengthFn);
  return applyOverlap(text, merged, config, lengthFn, protectedRanges);
}
