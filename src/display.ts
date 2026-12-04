import type { Theme } from "@earendil-works/pi-coding-agent";
import { getTerminalColorMode, rgbColor, stripTerminalSequences, styleText } from "@earendil-works/pi-tui";
import { isTerminalState, type RunSummary } from "./run-store.js";
import type { WorktreeBundleInfo } from "./worktrees.js";

/** Child-authored strings must never execute terminal controls in a UI surface. */
export function safeText(value: string): string {
	return stripTerminalSequences(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\r/g, "");
}

export function oneLine(value: string, limit = 100): string {
	const text = safeText(value).replace(/\s+/g, " ");
	return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}…`;
}

export function elapsed(run: RunSummary, now = Date.now()): string {
	const start = Date.parse(run.startedAt ?? run.createdAt);
	const end = run.endedAt ? Date.parse(run.endedAt) : now;
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "?";
	const seconds = Math.floor((end - start) / 1000);
	return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

export function runTitle(run: RunSummary): string {
	return `${oneLine(run.label ?? run.task, 60)} [${run.id.slice(0, 8)}]`;
}

const STATE_COLOURS = {
	blue: { dark: rgbColor(96, 165, 250), light: rgbColor(37, 99, 235) },
	amber: { dark: rgbColor(251, 191, 36), light: rgbColor(180, 83, 9) },
	yellow: { dark: rgbColor(250, 204, 21), light: rgbColor(161, 98, 7) },
	green: { dark: rgbColor(74, 222, 128), light: rgbColor(21, 128, 61) },
	red: { dark: rgbColor(248, 113, 113), light: rgbColor(185, 28, 28) },
	gray: { dark: rgbColor(148, 163, 184), light: rgbColor(100, 116, 139) },
};

export interface StatusBadge { label: string; colour: keyof typeof STATE_COLOURS }

/** A display interpretation, never a new lifecycle state or a judgment of task quality. */
export function runBadge(run: RunSummary, now = Date.now()): StatusBadge {
	switch (run.state) {
		case "queued": return { label: "queued", colour: "amber" };
		case "starting": return { label: "starting", colour: "blue" };
		case "running": {
			const last = run.presentation?.lastActivityAt ?? run.startedAt;
			if (run.outputProtocol && run.outputProtocol !== "raw" && last) {
				const minutes = Math.floor((now - Date.parse(last)) / 60_000);
				if (minutes >= 2) return { label: `quiet · no stdout for ${minutes}m`, colour: "yellow" };
			}
			return { label: "running", colour: "blue" };
		}
		case "stopping": return { label: "stopping", colour: "yellow" };
		case "cancelled": return { label: "Cancelled", colour: "gray" };
		case "timed_out": return { label: "Timed out", colour: "yellow" };
		case "interrupted": return { label: "Interrupted", colour: "red" };
		case "launch_failed": return { label: "Launch failed", colour: "red" };
		case "exited":
			if (run.error || run.signal || (run.exitCode != null && run.exitCode !== 0) || run.presentation?.reportedError) return { label: "Error", colour: "red" };
			if (run.exitCode == null) return { label: "Unknown exit", colour: "gray" };
			if (run.presentation?.protocolWarning && !run.presentation.finalAnswer) return { label: "Output warning", colour: "amber" };
			return { label: "Success (exit 0)", colour: "green" };
	}
}

export function paintBadge(badge: StatusBadge, theme: Theme): string {
	return styleText(`● ${oneLine(badge.label, 48)}`, { fg: STATE_COLOURS[badge.colour][theme.appearance === "light" ? "light" : "dark"] }, getTerminalColorMode());
}

export function stateIndicator(run: RunSummary, theme: Theme, now = Date.now()): string {
	return paintBadge(runBadge(run, now), theme);
}

export function runLine(run: RunSummary, now = Date.now(), theme?: Theme): string {
	return `${runTitle(run)} · ${theme ? stateIndicator(run, theme, now) : run.state} · ${elapsed(run, now)}${run.worktreeBundle ? ` · ${run.worktreeBundle.members.length} worktrees` : run.isolation === "worktree" ? " · worktree" : ""}`;
}

export function bundleLines(bundle: WorktreeBundleInfo): string[] {
	return [`Worktree bundle: ${bundle.path}`, ...bundle.members.flatMap((member) => [
		`${member.name}: ${member.path} (${member.state})`,
		`  Branch: ${member.branch} · Ref: ${member.ref}`,
		`  Source: ${member.sourceRoot}`,
		`  Base: ${member.baseCommit}`,
		...(member.state === "failed" ? [`  ${member.note}`] : []),
	])];
}

export function runActivity(run: RunSummary): string {
	return run.queueReason ?? run.error?.message ?? run.presentation?.protocolWarning
		?? (isTerminalState(run.state) ? (run.presentation?.finalAnswer ? "Answer available" : "No final answer extracted")
			: run.presentation?.activity ?? (run.state === "running" ? "Running; activity unavailable" : ""));
}
