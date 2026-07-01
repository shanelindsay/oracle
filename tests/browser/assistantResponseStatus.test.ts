import { createContext, Script } from "node:vm";
import { describe, expect, test } from "vitest";
import {
  buildActiveThinkingStatusPredicateJsForTest,
  buildAssistantSnapshotExpressionForTest,
  isSingleCharacterAssistantCaptureForTest,
  matchesThinkingStatusLabelForTest,
} from "../../src/browser/actions/assistantResponse.js";

function evaluatePredicate(text: string, generating: boolean): boolean {
  const predicate = buildActiveThinkingStatusPredicateJsForTest("isActiveThinkingStatus");
  const context = createContext({
    String,
    document: {
      querySelector: () => (generating ? {} : null),
    },
  });
  return new Script(
    `${predicate}\nisActiveThinkingStatus({ text: ${JSON.stringify(text)} });`,
  ).runInContext(context) as boolean;
}

describe("assistant thinking-status capture", () => {
  const statusLabels = [
    "Pro thinking",
    "Finalizing answer",
    "Thinking",
    "Reading",
    "Thought for 12s",
    "Pro thinking - planning",
  ];

  test.each(statusLabels)("suppresses active status label %j", (label) => {
    expect(matchesThinkingStatusLabelForTest(label)).toBe(true);
    expect(evaluatePredicate(label, true)).toBe(true);
  });

  test.each(statusLabels)("suppresses status-only label without a stop button %j", (label) => {
    expect(evaluatePredicate(label, false)).toBe(true);
  });

  test("does not suppress normal text while generation is active", () => {
    expect(evaluatePredicate("Thinking about the design, use Postgres.", true)).toBe(false);
  });

  test("does not suppress final answer text that includes thought duration", () => {
    expect(evaluatePredicate("Thought for 12s\n\nUse Postgres for the durable queue.", false)).toBe(
      false,
    );
  });

  test("uses the active-status predicate in snapshot capture", () => {
    const expression = buildAssistantSnapshotExpressionForTest();
    expect(expression).toContain("isActiveThinkingStatus");
    expect(expression).toContain("thought for");
    expect(expression).toContain("const fallback = extractFallback();");
    expect(expression).toContain("isSingleCharacterCapture");
  });

  test("classifies one-character text as incomplete capture", () => {
    expect(isSingleCharacterAssistantCaptureForTest({ text: "I" })).toBe(true);
    expect(isSingleCharacterAssistantCaptureForTest({ text: "OK" })).toBe(false);
    expect(
      isSingleCharacterAssistantCaptureForTest({
        text: "Generated image.",
        html: "/backend-api/estuary/content?id=file_123",
      }),
    ).toBe(false);
  });
});
