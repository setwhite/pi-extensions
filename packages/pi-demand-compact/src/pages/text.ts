/** 把多行提问压成一行，保留全部文字。 */
function userText(text: string): string {
	return text.trim().replace(/\s+/gu, " ");
}

/** 把多行提问压成一行，长度按 Unicode 码点计。 */
export function userExcerpt(text: string, maxChars: number): string {
	const line = userText(text);
	return Array.from(line.slice(0, maxChars * 2))
		.slice(0, maxChars)
		.join("");
}

/** CJK 字符与全角标点：一个字符约一个 token。 */
export const CJK =
	/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60]/g;
