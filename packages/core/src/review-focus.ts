export const reviewFocusOptions = {
  balanced: { label: "Balanced", instruction: "Balance correctness, user impact and test coverage." },
  correctness: { label: "Correctness", instruction: "Prioritize behavioral regressions, boundary conditions and failure handling." },
  testing: { label: "Test coverage", instruction: "Prioritize changed behavior that lacks meaningful tests and suggest concrete cases." },
} as const;
export type ReviewFocus = keyof typeof reviewFocusOptions;
export function isReviewFocus(value: unknown): value is ReviewFocus {
  return typeof value === "string" && Object.hasOwn(reviewFocusOptions, value);
}
export type ReviewSettings = {
  reviewFocus: ReviewFocus;
  reviewInstruction: string;
  bitbucketConnected: boolean;
};
