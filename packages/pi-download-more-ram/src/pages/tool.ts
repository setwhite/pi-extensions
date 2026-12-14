import { access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { writeImmutable } from "./io.ts";
import { safeToolName, toolPath, toolRelPath } from "./path.ts";
import type { PageWriteTarget } from "./types.ts";

const UTF8 = new TextEncoder();
const HASH_CHARS = 8;

export type ToolDirection = "input" | "output";

export type ToolFileSpec = {
	readonly toolName: string;
	readonly direction: ToolDirection;
	readonly target?: string;
	readonly field?: string;
	readonly content: string;
};

export type PreparedToolFile = {
	readonly target: Pick<PageWriteTarget, "dir" | "sessionId">;
	readonly toolName: string;
	readonly direction: ToolDirection;
	readonly hash: string;
	readonly relPath: string;
	readonly path: string;
	readonly content: string;
	readonly lines: number;
	readonly bytes: number;
};

/** 仅在内存计算路径与内容，不落盘；同内容跨分支与重复调用生成同一哈希。 */
export async function prepareToolFile(
	spec: ToolFileSpec,
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): Promise<PreparedToolFile> {
	const toolName = safeToolName(spec.toolName);
	const raw = spec.content;
	const lines = raw === "" ? 0 : raw.split(/\r?\n/).length;
	const bytes = Buffer.byteLength(raw);
	const label = spec.field
		? `${spec.direction}: ${spec.field}`
		: spec.direction;
	const header = [`# tool: ${spec.toolName} (${label})`];
	const targetLine = spec.target?.split(/\r?\n/, 1)[0]?.trim();
	if (targetLine) header.push(`target: ${targetLine}`);
	header.push(`lines: ${lines}`, `bytes: ${bytes}`);
	const body = raw.endsWith("\n") ? raw : `${raw}\n`;
	const content = `${header.join("\n")}\n\n${body}`;
	const hash = await hashOf(content);
	return {
		target,
		toolName,
		direction: spec.direction,
		hash,
		relPath: toolRelPath(toolName, hash),
		path: toolPath(target, toolName, hash),
		content,
		lines,
		bytes,
	};
}

/** 幂等落盘：同哈希文件已存在时直接跳过写入，避免重复写盘。 */
export async function writePreparedToolFile(
	file: PreparedToolFile,
): Promise<string> {
	try {
		await access(file.path);
		return file.path;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	await mkdir(dirname(file.path), { recursive: true });
	await writeImmutable(file.path, file.content);
	return file.path;
}

async function hashOf(content: string): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest(
		"SHA-256",
		UTF8.encode(content),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	)
		.join("")
		.slice(0, HASH_CHARS);
}
