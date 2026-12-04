import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isPidAlive, isProcessGroupAlive } from "../src/process.js";
import { isTerminalState, type StoredRun } from "../src/run-store.js";
import { RpcTestClient, type RpcRecord } from "./fixtures/rpc-client.js";

function reply(res: ServerResponse, delta: object, finishReason: "stop" | "tool_calls") {
	res.writeHead(200, { "Content-Type": "text/event-stream" });
	for (const choice of [{ delta: { role: "assistant", ...delta }, finish_reason: null }, { delta: {}, finish_reason: finishReason }]) {
		res.write(`data: ${JSON.stringify({ id: "steering-test", object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`);
	}
	res.end("data: [DONE]\n\n");
}

function tool(res: ServerResponse, name: string, args: object, call: number) {
	reply(res, { tool_calls: [{ index: 0, id: `call-${call}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls");
}

function result(record: RpcRecord) {
	assert.equal(record.isError, false, JSON.stringify(record.result));
	return JSON.parse(record.result.content[0].text);
}

function latch() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => { resolve = done; });
	return { promise, resolve };
}

// Only the model's decisions are scripted. Both Pi instances and their public
// tool/RPC calls, worker session, filesystem writes and process cleanup are real.
test("offline Pi parent steers a live worker through the public tool", { timeout: 40000 }, async () => {
	const root = await mkdtemp(join(tmpdir(), "supervisor-model-steer-"));
	const agentDir = join(root, "agent");
	const config = join(agentDir, "agent-supervisor");
	const project = join(root, "project");
	const marker = "write this after steering\n";
	const instruction = `Write redirected.txt with this content: ${marker.trimEnd()}`;
	const workerWaiting = latch();
	const releaseWorker = latch();
	let parentCalls = 0;
	let workerCalls = 0;
	let steerSeen = false;
	const server = createServer(async (req, res) => {
		try {
			let body = "";
			for await (const chunk of req) body += chunk.toString();
			const { model, messages } = JSON.parse(body);
			if (model === "worker") {
				switch (++workerCalls) {
					case 1:
						workerWaiting.resolve();
						await releaseWorker.promise;
						return reply(res, { content: "Original answer" }, "stop");
					case 2:
						steerSeen = messages.some((msg: { role: string; content: string | { type: string; text?: string }[] }) => msg.role === "user"
							&& (typeof msg.content === "string" ? msg.content === instruction : msg.content.some((part) => part.type === "text" && part.text === instruction)));
						assert.ok(steerSeen, "worker must receive the new user message before it writes");
						return tool(res, "write", { path: "redirected.txt", content: marker }, 1);
					case 3: return reply(res, { content: "Redirect complete" }, "stop");
				}
			} else if (model === "parent") {
				const call = ++parentCalls;
				if (call === 1) return tool(res, "agent_start", { task: "Original task", model: "offline/worker", timeoutMs: 20000 }, call);
				const last = messages.at(-1);
				assert.equal(last.role, "tool");
				const info = JSON.parse(last.content);
				if (info.disposition === "queued") return reply(res, { content: "Steering queued" }, "stop");
				if (info.state === "running" && info.canSteer === true) return tool(res, "agent_steer", { id: info.id, message: instruction }, call);
				assert.ok(call <= 8 && ["starting", "running"].includes(info.state));
				await workerWaiting.promise;
				return tool(res, "agent_get", { id: info.id }, call);
			}
			throw new Error(`Unexpected model call: ${model}`);
		} catch (error) { res.writeHead(400).end(String(error)); }
	});
	let client: RpcTestClient | undefined;
	try {
		await Promise.all([mkdir(config, { recursive: true }), mkdir(project)]);
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const port = (server.address() as { port: number }).port;
		await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { offline: {
			baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "test-only",
			models: ["parent", "worker"].map((id) => ({ id, reasoning: false, input: ["text"], contextWindow: 100000, maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })),
		} } }));
		const bin = process.env.PI_BIN ?? "pi";
		const common = ["--offline", "--no-mcp", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--mode", "rpc"];
		await writeFile(join(config, "profiles.json"), JSON.stringify({ defaultProfile: "local", profiles: { local: {
			executable: bin, taskTransport: "pi-rpc", outputProtocol: "pi-jsonl", modelArgs: ["--model", "{model}"],
			args: [...common, "--session", "{session}", "{modelArgs}", "--no-tools", "--tools", "write"],
		} } }));
		const parent = spawn(bin, [...common, "--no-session", "--extension", resolve("src/index.ts"), "--model", "offline/parent", "--no-tools", "--tools", "agent_start,agent_get,agent_steer"], {
			cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"), PI_OFFLINE: "1", PI_TELEMETRY: "0" }, stdio: ["pipe", "pipe", "pipe"],
		});
		client = new RpcTestClient(parent);
		const state = await client.request({ type: "get_state" });
		assert.equal(state.data?.model?.provider, "offline");
		const response = await client.request({ type: "prompt", message: "Start, inspect and redirect one worker." });
		assert.equal(response.data?.disposition, "started");
		await client.waitFor((r) => r.type === "agent_settled", 15000);
		const calls = client.records.filter((r) => r.type === "tool_execution_end");
		assert.deepEqual(calls.filter((r) => r.toolName !== "agent_get").map((r) => r.toolName), ["agent_start", "agent_steer"]);
		const { id } = result(calls[0]);
		const inspected = result(calls.at(-2)!);
		assert.equal(calls.at(-2)?.toolName, "agent_get");
		assert.equal(inspected.id, id);
		assert.equal(inspected.state, "running");
		assert.equal(inspected.canSteer, true);
		const ack = result(calls.at(-1)!);
		assert.equal(ack.id, id);
		assert.equal(ack.disposition, "queued");
		assert.equal(steerSeen, false, "acknowledgement precedes delivery");
		const directory = join(config, "runtime", "runs", createHash("sha256").update(state.data.sessionId).digest("hex"));
		const readRun = async () => JSON.parse(await readFile(join(directory, `${id}.json`), "utf8")) as StoredRun;
		const live = await readRun();
		assert.equal(live.state, "running");
		assert.ok(live.processPid && isPidAlive(live.processPid));
		releaseWorker.resolve();
		const deadline = Date.now() + 10000;
		let ended = await readRun();
		while (!isTerminalState(ended.state) && Date.now() < deadline) { await sleep(25); ended = await readRun(); }
		assert.equal(ended.state, "exited", ended.error?.message ?? "expected normal exit");
		assert.equal(ended.exitCode, 0);
		assert.equal(ended.processPid, live.processPid);
		assert.equal(ended.processStartIdentity, live.processStartIdentity);
		assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith(".json")), [`${id}.json`]);
		assert.ok(steerSeen, ended.presentation?.protocolWarning ?? "expected steering to reach the worker");
		assert.equal(workerCalls, 3);
		assert.equal(await readFile(join(project, "redirected.txt"), "utf8"), marker);
		assert.equal(ended.presentation?.finalAnswer, "Redirect complete");
		assert.equal(isPidAlive(live.processPid), false);
		assert.equal(isProcessGroupAlive(live.processPid), false);
		await client.close();
		client = undefined;
		assert.ok(parent.pid);
		assert.equal(isPidAlive(parent.pid), false);
	} finally {
		await client?.close();
		releaseWorker.resolve();
		workerWaiting.resolve();
		server.closeAllConnections();
		await new Promise<void>((done) => server.close(() => done()));
		await rm(root, { recursive: true, force: true });
	}
});
