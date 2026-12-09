import { type KeyId, matchesKey } from "@earendil-works/pi-tui";

export function matches(data: string, key: string): boolean {
	try {
		return matchesKey(data, key as KeyId);
	} catch {
		return false;
	}
}

/**
 * 按整段文本判断可打印：输入法一次提交可能带多个字符（多汉字、代理对 emoji、
 * 带修饰符的组合 emoji），整段都算可打印。控制字符与转义序列仍拒绝，规则与
 * pi-tui 的 Input 一致：C0（含 ESC）、DEL、C1。
 */
export function isPrintable(data: string): boolean {
	if (data === "") return false;
	for (const char of data) {
		const code = char.codePointAt(0) ?? 0;
		if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f))
			return false;
	}
	return true;
}
