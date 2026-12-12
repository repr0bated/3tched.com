import type { Spec } from "@json-render/core";
import { antigravitySpec } from "./antigravity.pagespec";
import { containersPageSpec } from "./containers.pagespec";

/**
 * Static route-to-spec registry (Req 5).
 *
 * Values are factory functions so specs that need construction (future) can
 * be lazy. Routes whose spec requires chatbot generation return null — the
 * shell's generatedRegion handles those by asking the chatbot.
 *
 * The shell's own frame (navigation, session controls) is NOT here — it is
 * built dynamically from the sealed surface list in shell.pagespec.ts.
 */
export const PAGE_SPECS: Record<string, () => Spec | null> = {
  "/antigravity": () => antigravitySpec,
  "/antigravity/chat": () => antigravitySpec,
  "/containers": () => containersPageSpec,
};

/** Look up the pre-computed spec for a route, or null for chatbot-generated routes. */
export function specForRoute(route: string): Spec | null {
  return PAGE_SPECS[route]?.() ?? null;
}
