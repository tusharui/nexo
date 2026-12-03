import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const patterns: Array<{ name: string; regex: RegExp }> = [
  { name: "google-api-key", regex: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: "clerk-secret", regex: /sk_(test|live)_[A-Za-z0-9]{20,}/ },
  { name: "qdrant-key", regex: /QDRANT_API_KEY\s*=\s*(?!replace_me)[A-Za-z0-9_-]{20,}/ },
  { name: "blob-token", regex: /BLOB_READ_WRITE_TOKEN\s*=\s*(?!replace_me)\S{20,}/ },
  { name: "private-key", regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const excluded = /(^|\/)(node_modules|\.next|package-lock\.json|data)\//;
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" })
  .split("\n")
  .filter((path) => path.length > 0 && !excluded.test(path));

const findings: string[] = [];
for (const path of tracked) {
  if (path === ".env" || path === ".env.example") continue;
  let content = "";
  try {
    content = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  for (const pattern of patterns) {
    if (pattern.regex.test(content)) {
      findings.push(`${path}: ${pattern.name}`);
    }
  }
}

if (findings.length > 0) {
  console.error("Potential secrets found:");
  for (const finding of findings) console.error(`  ${finding}`);
  process.exitCode = 1;
} else {
  console.log(`Secret scan passed (${tracked.length} tracked files).`);
}
