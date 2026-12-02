import type { UseQueryResult } from "@tanstack/react-query";

/**
 * The three states every data-driven view renders. Views take a `Remote<T>`
 * so they can be fed from TanStack Query (`fromQuery`) or from a hand-run flow.
 */
export type Remote<T> =
  | { status: "loading" }
  | { status: "error"; error: string; retry?: () => void }
  | { status: "ready"; data: T };

export const loading = <T>(): Remote<T> => ({ status: "loading" });
export const ready = <T>(data: T): Remote<T> => ({ status: "ready", data });
export const failed = <T>(error: unknown, retry?: () => void): Remote<T> => ({ status: "error", error: errorText(error), retry });

/** Turn any thrown value into one sentence a person can read. */
export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "Something went wrong.";
}

export function fromQuery<T>(q: UseQueryResult<T>): Remote<T> {
  if (q.isSuccess) return { status: "ready", data: q.data };
  if (q.isError) return { status: "error", error: errorText(q.error), retry: () => void q.refetch() };
  return { status: "loading" };
}
