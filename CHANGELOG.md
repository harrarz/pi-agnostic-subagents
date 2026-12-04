# Changelog

## [Unreleased]

- Replace verbose TUI exit notices with two-line, color-coded process summaries. The live view flags quiet runs without stopping them; full answers, diagnostics, and worktree details remain in `/agent`.

- Decode Claude Code output through a `claude-stream-json` protocol: the bundled `claude-code` profile now launches with `--output-format stream-json --verbose` and reports live tool activity, a readable transcript, and the final answer from the CLI's `result` record, falling back to the last top-level assistant text when a successful record carries no text. Failed or missing results never publish an answer.
- Add `low`–`max` effort selection (`--effort`) for the bundled Claude Code `sonnet` and `opus` models. Omitted effort leaves the CLI default unchanged.

## [0.2.0]

- Add opt-in worker extension modes (`none`, `inherit`, `custom`), trusted named sets, per-profile preferences, run overrides, and a TUI picker/rerun editor. Existing profiles and the default extension-free launch remain unchanged.
- Persist resolved selections for follow-up/rerun, suppress this supervisor inside workers, and report extension failures or unsupported blocking dialogs without clean answers or automatic approvals.
- Await stdin task-write completion before finalizing an exit, so a late write failure cannot become a clean process outcome.
- Remove planning/validation documents and shorten the configuration guide.

## [0.1.1]

- Publish the updated, more concise README. No runtime changes.

## [0.1.0]

- Prepare the first public release as `@harrarz/pi-agnostic-subagents`.
- Package the existing explicit, agent-agnostic launch/control workflow, trusted CLI profiles, model preferences, private history, bounded output, and optional worktrees.
- Preserve `/agent`, model tool names, and existing `agent-supervisor` configuration/runtime paths.
- Add MIT licensing, concise architecture documentation, public package metadata, package-content checks, and offline CI.
- Handle argument-transport children that exit before the OS birth-identity lookup, only after observing their actual child-process exit and verifying owned descendant cleanup. Unverified live children and unsent stdin/RPC tasks still fail closed.
- Retry transient process-inspection gaps within the existing cleanup deadline, without signalling from unavailable snapshots. Persistent inspection failures still report interrupted/unverified cleanup.
- Bound Linux ownership scans by process birth time so protected processes predating the run do not block cleanup. Unreadable potential descendants still fail closed.
- Recognize terminated Linux zombie/dead tasks and retry transient final-scan failures within the existing deadline. Live-process ownership and original process-group checks remain required.
