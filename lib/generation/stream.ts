export function unescapeJsonString(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])/g, (_match, escape: string) => {
    if (escape.startsWith("u")) {
      return String.fromCodePoint(parseInt(escape.slice(1), 16));
    }
    switch (escape) {
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "/":
        return "/";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      default:
        return escape;
    }
  });
}

export function extractAnswerDelta(
  raw: string,
  displayedLength: number,
): { delta: string; displayedLength: number } {
  const match = /"answer"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(raw);
  if (!match?.[1]) {
    return { delta: "", displayedLength };
  }
  const answer = unescapeJsonString(match[1]);
  if (answer.length <= displayedLength) {
    return { delta: "", displayedLength };
  }
  return {
    delta: answer.slice(displayedLength),
    displayedLength: answer.length,
  };
}
