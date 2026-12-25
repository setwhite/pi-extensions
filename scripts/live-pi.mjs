import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Shared by all live suites: PI_E2E_MODEL wins, otherwise the user's Pi default.
export async function resolveLiveModel(sdk, cwd) {
	const defaults = sdk.SettingsManager.create(cwd, sdk.getAgentDir());
	const selected =
		process.env.PI_E2E_MODEL ??
		`${defaults.getDefaultProvider()}/${defaults.getDefaultModel()}`;
	const slash = selected.indexOf("/");
	const modelRuntime = await sdk.ModelRuntime.create({
		refreshOnCreate: false,
	});
	const available =
		slash > 0 ? await modelRuntime.getAvailable(selected.slice(0, slash)) : [];
	const model = available.find(
		(item) => `${item.provider}/${item.id}` === selected,
	);
	if (!model) {
		throw new Error(
			`Unavailable model: ${selected}. Set PI_E2E_MODEL=provider/model and sign in with pi auth login.`,
		);
	}
	return { model, modelRuntime };
}

async function openSession(sdk, cwd, { extensions, tools }) {
	// Use the user's model and auth, never their project, history, prompts or plugins.
	const { model, modelRuntime } = await resolveLiveModel(sdk, cwd);
	const settingsManager = sdk.SettingsManager.inMemory({
		cacheWarming: "off",
		compaction: { enabled: false },
		retry: { enabled: false },
	});
	const resourceLoader = new sdk.DefaultResourceLoader({
		cwd,
		agentDir: cwd,
		settingsManager,
		extensionFactories: extensions,
		noExtensions: true,
		noSkills: true,
		noContextFiles: true,
		noPromptTemplates: true,
		noThemes: true,
	});
	await resourceLoader.reload();
	const { errors } = resourceLoader.getExtensions();
	if (errors.length)
		throw new Error(errors.map(({ error }) => error).join("\n"));
	const { session } = await sdk.createAgentSession({
		cwd,
		agentDir: cwd,
		modelRuntime,
		model,
		thinkingLevel: "low",
		settingsManager,
		resourceLoader,
		sessionManager: sdk.SessionManager.inMemory(cwd),
		tools,
	});
	return session;
}

export async function withLivePi(sdk, options, run) {
	const cwd = await mkdtemp(join(tmpdir(), "pi-live-"));
	let session;
	try {
		session = await openSession(sdk, cwd, options);
		const { provider, id } = session.model;
		const replies = [];
		const limit = options.maxReplies ?? 12;
		session.subscribe((event) => {
			if (event.type === "message_end" && event.message.role === "assistant") {
				replies.push(event.message);
				if (replies.length >= limit) void session.abort();
			}
		});
		console.log(`[live] ${provider}/${id}`);
		let failure;
		try {
			await run(session);
		} catch (error) {
			failure = error;
		}
		if (replies.length >= limit)
			throw new Error(`Live test exceeded its ${limit}-reply budget`, {
				cause: failure,
			});
		const failed = replies.find(
			(reply) => reply.stopReason === "error" || reply.stopReason === "aborted",
		);
		if (failed)
			throw new Error(failed.errorMessage || failed.stopReason, {
				cause: failure,
			});
		if (failure) throw failure;
		const output = replies.reduce((sum, reply) => sum + reply.usage.output, 0);
		if (!(output > 0)) throw new Error("No live model output recorded");
		console.log(`[live] ${replies.length} replies, ${output} output tokens`);
	} finally {
		session?.dispose();
		await rm(cwd, { recursive: true, force: true });
	}
}
