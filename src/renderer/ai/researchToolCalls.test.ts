import { describe, expect, it } from "vitest";
import { isToolMarkup, parseToolCall } from "./researchToolCalls";

const observed = '<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name="reactio_draw">' +
  '<｜｜DSML｜｜ parameter name="smiles" string="false">"c1ccccc1"</｜｜DSML｜｜ parameter>' +
  '<｜｜DSML｜｜ parameter name="title" string="true">苯环</｜｜DSML｜｜ parameter>' +
  '</｜｜DSML｜｜ invoke> </｜｜DSML｜｜ calls>';

describe("conversation tool protocol", () => {
  it("reads the single tool call from the observed DeepSeek drawing reply", () => {
    expect(parseToolCall(observed)).toEqual({
      action: "tool", tool: "reactio_draw", arguments: { smiles: "c1ccccc1", title: "苯环" },
    });
  });

  it("preserves the tool name and arguments in structured JSON", () => {
    expect(parseToolCall('{"action":"tool","tool":"reactio_draw","arguments":{"smiles":"CCO"}}')).toEqual({
      action: "tool", tool: "reactio_draw", arguments: { smiles: "CCO" },
    });
  });

  it("never executes partial, embedded, repeated or malformed tool calls", () => {
    for (const invalid of [observed.slice(0, -8), "Example: " + observed, observed + observed,
      observed.replace('"false"', '"no"'), observed.replace('"c1ccccc1"', 'not JSON')]) {
      expect(isToolMarkup(invalid)).toBe(true);
      expect(parseToolCall(invalid)).toBeUndefined();
    }
  });
});
