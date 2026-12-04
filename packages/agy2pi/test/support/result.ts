import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** 子侧落盘的唯一完成信号：测试直接把 result.json 摆到 run 目录。 */
export async function writeResult(
	runDir: string,
	result: Record<string, unknown>,
): Promise<void> {
	await mkdir(runDir, { recursive: true });
	await writeFile(join(runDir, "result.json"), JSON.stringify(result));
}
