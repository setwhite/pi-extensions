import { readFile } from "node:fs/promises";

/** --objective-file / --message-file 的唯一读口：落盘与读盘都留在 protocol。 */
export async function readTextFile(path: string): Promise<string> {
	return await readFile(path, "utf8");
}
