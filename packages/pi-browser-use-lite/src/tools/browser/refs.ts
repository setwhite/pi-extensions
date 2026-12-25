/**
 * 页面引用形如 `6u350e16`，每行要花五六个 token。模型只看递增的短号，
 * 进出桥时在这里换算。短号从不复用，过期引用仍由浏览器端报 stale。
 */
const FULL = /^[0-9a-z]{5,}e\d+$/;
/** 浏览器端在正文里标引用时加的前缀。页面自己的 `@name` 不会带它。 */
const MARK = /\u2063@([0-9a-z]+)/g;

export interface Refs {
	/** 把浏览器端结果里的引用换成短号。 */
	shorten<T>(value: T): T;
	/** 把参数里的短号换回完整引用。 */
	expand(params: Record<string, unknown>): Record<string, unknown>;
}

export function createRefs(): Refs {
	const shortOf = new Map<string, string>();
	const fullOf = new Map<string, string>();
	const short = (ref: string) => {
		if (!FULL.test(ref)) return ref;
		let known = shortOf.get(ref);
		if (known === undefined) {
			known = String(shortOf.size + 1);
			shortOf.set(ref, known);
			fullOf.set(known, ref);
		}
		return known;
	};
	const full = (ref: unknown) =>
		typeof ref === "string" ? (fullOf.get(ref) ?? ref) : ref;
	const record = (value: unknown): value is Record<string, unknown> =>
		!!value && typeof value === "object" && !Array.isArray(value);

	function observed(source: Record<string, unknown>) {
		const out = { ...source };
		if (Array.isArray(out.elements))
			out.elements = out.elements.map((el) => ({ ...el, ref: short(el.ref) }));
		if (record(out.element) && typeof out.element.ref === "string")
			out.element = { ...out.element, ref: short(out.element.ref) };
		for (const key of ["text", "summary"]) out[key] = marked(out[key]);
		if (record(out.changes)) out.changes = changed(out.changes);
		return out;
	}
	const marked = (text: unknown) =>
		typeof text === "string"
			? text.replace(MARK, (_, ref) => `@${short(ref)}`)
			: text;
	function changed(source: Record<string, unknown>) {
		return {
			...source,
			text: marked(source.text),
			lines: (source.lines as string[] | undefined)?.map((line: string) =>
				line.replace(/^([+~-] )(\S+)/, (_, sign, ref) => sign + short(ref)),
			),
		};
	}

	return {
		shorten<T>(value: T): T {
			if (!record(value)) return value;
			const out: Record<string, unknown> = observed(value);
			if (record(out.snapshot)) out.snapshot = observed(out.snapshot);
			if (record(out.changed)) out.changed = changed(out.changed);
			return out as T;
		},
		expand(params) {
			const out = { ...params };
			if ("ref" in out) out.ref = full(out.ref);
			for (const key of ["from", "to"]) {
				const point = out[key];
				if (record(point) && "ref" in point)
					out[key] = { ...point, ref: full(point.ref) };
			}
			return out;
		},
	};
}
