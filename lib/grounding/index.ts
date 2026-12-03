export {
  defaultGroundingConfig,
  groundingConfigSchema,
  resolveGroundingConfig,
} from "@/lib/grounding/config";
export {
  buildGroundedSystemInstruction,
  buildGroundedUserPrompt,
} from "@/lib/grounding/prompt";
export {
  groundedResponseJsonSchema,
  groundedResponseSchema,
} from "@/lib/grounding/schema";
export { GROUNDING_ABSTENTION_ANSWER, groundAnswer } from "@/lib/grounding/service";
export type {
  GroundingConfig,
  GroundingDiagnostics,
  GroundingInput,
  GroundingResult,
} from "@/lib/grounding/types";
