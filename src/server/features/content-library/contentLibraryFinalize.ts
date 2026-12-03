import type { WorkflowStep } from "cloudflare:workers";
import { writeContentLibraryIndexes } from "@/server/features/content-library/contentLibraryWriter";
import { LIGHTHOUSE_PERSIST_STEP } from "@/server/workflows/auditStepConfigs";
import { pgStep } from "@/server/workflows/pgStep";

/**
 * The audit's last content library step: builds the link and search indexes.
 * Best effort, so a failure leaves the audit complete without a library.
 */
export function finalizeContentLibrary(
  step: WorkflowStep,
  input: { projectId: string; auditId: string },
) {
  return pgStep(step, "content-library", LIGHTHOUSE_PERSIST_STEP, async () => {
    try {
      await writeContentLibraryIndexes(input);
    } catch (error) {
      console.warn(
        `Failed to build content library for ${input.auditId}:`,
        error,
      );
    }
  });
}
