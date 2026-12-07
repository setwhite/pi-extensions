/** 严格 JSON 的词法层：按字符推进。字符串与数字的转义、范围交给 JSON.parse 解码。 */

export class JsonSyntaxError extends Error {}

const WHITESPACE = new Set([" ", "\t", "\n", "\r"]);

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

export class Cursor {
	index = 0;
	readonly source: string;

	constructor(source: string) {
		this.source = source;
	}

	get char(): string | undefined {
		return this.source[this.index];
	}

	skipWhitespace(): void {
		while (WHITESPACE.has(this.char ?? "")) this.index += 1;
	}

	take(text: string): boolean {
		if (!this.source.startsWith(text, this.index)) return false;
		this.index += text.length;
		return true;
	}

	expect(text: string): void {
		if (!this.take(text)) this.fail(`expected '${text}'`);
	}

	string(): string {
		const start = this.index;
		this.index += 1;
		for (;;) {
			const char = this.char;
			if (char === undefined) return this.fail("unterminated string");
			if (char === "\\") {
				this.index += 2;
				continue;
			}
			if (char === '"') break;
			if (char < " ") this.fail("unescaped control character in string");
			this.index += 1;
		}
		this.index += 1;
		try {
			return JSON.parse(this.source.slice(start, this.index)) as string;
		} catch {
			this.index = start;
			return this.fail("unsupported escape");
		}
	}

	number(): number {
		const match = NUMBER.exec(this.source.slice(this.index));
		if (match === null) return this.fail("malformed number");
		this.index += match[0].length;
		return Number(match[0]);
	}

	fail(message: string): never {
		const consumed = this.source.slice(0, this.index);
		const line = consumed.split("\n").length;
		const column = this.index - consumed.lastIndexOf("\n");
		throw new JsonSyntaxError(`${line}:${column}: ${message}`);
	}
}
