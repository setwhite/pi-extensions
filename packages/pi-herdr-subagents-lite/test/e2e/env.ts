// 隔离的 pi agent 目录与临时项目：只从真实目录借 auth.json 与模型选择。
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { REAL_AGENT_DIR, REPO } from "./prereq.ts";

export interface IsolatedEnv {
	agentDir: string;
	project: string;
	runsDir: string;
	sessionsDir: string;
}

export function prepareDirs(root: string): IsolatedEnv {
	const agentDir = join(root, "agent");
	const project = join(root, "project");
	const runsDir = join(agentDir, "pi-herdr-subagents-lite", "runs");
	const sessionsDir = join(agentDir, "pi-herdr-subagents-lite", "sessions");
	mkdirSync(join(agentDir, "sessions"), { recursive: true });
	mkdirSync(runsDir, { recursive: true });
	mkdirSync(sessionsDir, { recursive: true });
	mkdirSync(project, { recursive: true });
	// Only public release material, never the user's checkout or session history.
	const workflows = join(project, ".github", "workflows");
	mkdirSync(workflows, { recursive: true });
	for (const name of ["ci.yml", "npm-publish.yml"])
		copyFileSync(
			join(REPO, "..", "..", ".github", "workflows", name),
			join(workflows, name),
		);
	copyFileSync(
		new URL(
			"../CHANGELOG.md",
			import.meta.resolve("@earendil-works/pi-coding-agent"),
		),
		join(project, "CHANGELOG.md"),
	);
	// 装上 herdr 的 pi 集成（hook authority）：不装时 herdr 靠屏幕检测推进状态，
	// agent.get 轮询缺失这类 bug 就测不出来。
	const extensions = join(agentDir, "extensions");
	mkdirSync(extensions, { recursive: true });
	copyFileSync(
		fixturePath("herdr-agent-state.ts"),
		join(extensions, "herdr-agent-state.ts"),
	);

	writeFileSync(
		join(agentDir, "trust.json"),
		JSON.stringify({ [root]: true, [project]: true }),
	);
	writeSettings(agentDir);
	writeConfig(agentDir);
	return { agentDir, project, runsDir, sessionsDir };
}

function fixturePath(name: string): string {
	return fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
}

/** 子代理继承 defaultProjectTrust，才不会在自己的 pane 里卡信任提示。 */
function writeSettings(agentDir: string): void {
	const defaults = SettingsManager.create(agentDir, REAL_AGENT_DIR);
	const selected = process.env.PI_E2E_MODEL;
	const split = selected?.indexOf("/") ?? -1;
	const provider =
		selected === undefined
			? defaults.getDefaultProvider()
			: selected.slice(0, split);
	const model =
		selected === undefined
			? defaults.getDefaultModel()
			: selected.slice(split + 1);
	if (!provider || !model || (selected !== undefined && split < 1))
		throw new Error("Set PI_E2E_MODEL=provider/model");
	const auth = JSON.parse(
		readFileSync(join(REAL_AGENT_DIR, "auth.json"), "utf8"),
	);
	if (!Object.hasOwn(auth, provider))
		throw new Error(`Sign in to ${provider} first`);
	writeFileSync(
		join(agentDir, "auth.json"),
		JSON.stringify({ [provider]: auth[provider] }),
		{ mode: 0o600, flag: "wx" },
	);
	writeFileSync(
		join(agentDir, "settings.json"),
		JSON.stringify({
			transport: defaults.getTransport(),
			extensions: [join(REPO, "src", "index.ts")],
			defaultTools: ["bash", "request_input", "subagent"],
			defaultProvider: provider,
			defaultModel: model,
			defaultThinkingLevel: "off",
			defaultProjectTrust: "always",
		}),
		"utf8",
	);
}

function writeConfig(agentDir: string): void {
	writeFileSync(
		join(agentDir, "pi-herdr-subagents-lite", "config.json"),
		JSON.stringify({
			aggregateWindowMs: 0,
			interruptGraceMs: 5000,
			runRetentionMs: 0,
		}),
		"utf8",
	);
}
