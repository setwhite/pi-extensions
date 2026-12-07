/** 严格 JSON 的结构层：注释、尾逗号、重复键都算错。重复键 JSON.parse 会静默丢弃，必须自己查。 */

import { Cursor, JsonSyntaxError } from "./json-cursor.ts";

export type Json =
	| null
	| boolean
	| number
	| string
	| Json[]
	| { [key: string]: Json };

export type ParsedJson =
	| {
			readonly ok: true;
			readonly value: Json;
			readonly duplicateKeys: string[];
	  }
	| { readonly ok: false; readonly error: string };

export function parseStrictJson(source: string): ParsedJson {
	const parser = new Parser(source);
	try {
		const value = parser.parse();
		return { ok: true, value, duplicateKeys: parser.duplicateKeys };
	} catch (error) {
		if (error instanceof JsonSyntaxError)
			return { ok: false, error: error.message };
		throw error;
	}
}

class Parser {
	readonly duplicateKeys: string[] = [];
	private readonly cursor: Cursor;

	constructor(source: string) {
		this.cursor = new Cursor(source);
	}

	parse(): Json {
		const value = this.value("");
		this.cursor.skipWhitespace();
		if (this.cursor.index < this.cursor.source.length) {
			this.cursor.fail("unexpected text after the value");
		}
		return value;
	}

	private value(path: string): Json {
		const cursor = this.cursor;
		cursor.skipWhitespace();
		const char = cursor.char;
		if (char === "{") return this.object(path);
		if (char === "[") return this.array(path);
		if (char === '"') return cursor.string();
		if (char === "-" || (char !== undefined && char >= "0" && char <= "9")) {
			return cursor.number();
		}
		if (cursor.take("true")) return true;
		if (cursor.take("false")) return false;
		if (cursor.take("null")) return null;
		return cursor.fail("expected a JSON value");
	}

	private object(path: string): Json {
		const cursor = this.cursor;
		cursor.index += 1;
		const value: Record<string, Json> = {};
		const keys = new Set<string>();
		cursor.skipWhitespace();
		if (cursor.take("}")) return value;
		for (;;) {
			cursor.skipWhitespace();
			if (cursor.char !== '"') cursor.fail("expected a property name");
			const key = cursor.string();
			const keyPath = path === "" ? key : `${path}.${key}`;
			if (keys.has(key)) this.duplicateKeys.push(keyPath);
			keys.add(key);
			cursor.skipWhitespace();
			cursor.expect(":");
			value[key] = this.value(keyPath);
			cursor.skipWhitespace();
			if (cursor.take(",")) continue;
			if (cursor.take("}")) return value;
			return cursor.fail("expected ',' or '}'");
		}
	}

	private array(path: string): Json {
		const cursor = this.cursor;
		cursor.index += 1;
		const value: Json[] = [];
		cursor.skipWhitespace();
		if (cursor.take("]")) return value;
		for (let index = 0; ; index += 1) {
			value.push(this.value(`${path}[${index}]`));
			cursor.skipWhitespace();
			if (cursor.take(",")) continue;
			if (cursor.take("]")) return value;
			return cursor.fail("expected ',' or ']'");
		}
	}
}
