import { Text, truncateToWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { PiExtensionApi } from "./pi-api.js";
import type { RunSummary } from "./run-store.js";
import { paintBadge, runBadge, safeText, type StatusBadge } from "./display.js";

export const COMPLETION_ENTRY = "agent-supervisor:completion";

interface CompletionCard {
	id: string;
	title: string;
	badge: StatusBadge;
	preview: string;
}

// Keep only a plain, bounded excerpt in the parent session, not the run record.
function excerpt(text: string, columns: number): string {
	return safeText(truncateToWidth(safeText(text).replace(/\s+/g, " ").trim(), columns));
}

function completionMessage(run: RunSummary): string {
	const { reportedError, protocolWarning, finalAnswer } = run.presentation ?? {};
	// Prefer the worker's specific error over a generic nonzero exit, but never
	// hide supervisor errors such as unverified cleanup or an undelivered task.
	if (run.state === "exited" && reportedError && (!run.error || run.error.code === "PROCESS_EXIT")) return reportedError;
	if (run.error) return run.error.message;
	if (run.state !== "exited") return "Open /agent for details.";
	if (run.signal) return `Stopped by ${run.signal}.`;
	if (run.exitCode == null) return "No exit code was recorded.";
	if (run.exitCode !== 0) return `Process exited with code ${run.exitCode}.`;
	return finalAnswer || protocolWarning || "No final answer extracted.";
}

export function completionCard(run: RunSummary): CompletionCard {
	return {
		id: run.id,
		title: excerpt(run.label || run.task, 60),
		badge: runBadge(run),
		preview: excerpt(completionMessage(run), 160) || "Open /agent for details.",
	};
}

export function renderCompletion(card: CompletionCard, expanded: boolean, theme: Theme) {
	const id = excerpt(card.id, 36);
	const header = `${paintBadge(card.badge, theme)} · ${excerpt(card.title, 60)} ${theme.fg("dim", `[${id.slice(0, 8)}]`)}`;
	const detail = `  ${theme.fg("muted", excerpt(card.preview, 160))}`;
	if (expanded) return new Text(`${header}\n${detail}\n  ${theme.fg("dim", `/agent show ${id}`)}`, 0, 0);
	return {
		render: (width: number) => [header, detail].map((line) => truncateToWidth(line, width)),
		invalidate() {},
	};
}

export function registerCompletionRenderer(pi: PiExtensionApi): void {
	pi.registerEntryRenderer<CompletionCard>(COMPLETION_ENTRY, (entry, { expanded }, theme) =>
		entry.data && renderCompletion(entry.data, expanded, theme));
}
