import { createContext } from "react";
import type { HplcCurveSpec } from "../../shared/hplc/curve-assistant";

/** Only the output that was explicitly opened or newly generated in its dock. */
export const ConversationCurve = createContext<{
  batchID: string;
  messageID: string;
  spec: HplcCurveSpec;
} | undefined>(undefined);
