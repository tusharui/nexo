export { defaultMMRConfig, mmrConfigSchema, resolveMMRConfig } from "@/lib/mmr/config";
export { logMMR } from "@/lib/mmr/log";
export { cosineSimilarity, mmrSelect } from "@/lib/mmr/service";
export type {
  MMRConfig,
  MMRDeps,
  MMRDiagnostics,
  MMRInput,
  MMRResult,
} from "@/lib/mmr/types";
