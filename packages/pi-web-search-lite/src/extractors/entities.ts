/** HTML 实体解码。 */

export function decodeEntities(text: string): string {
	return text.replace(
		/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi,
		(match, hex?: string, dec?: string, name?: string) => {
			if (hex) return codePoint(Number.parseInt(hex, 16));
			if (dec) return codePoint(Number.parseInt(dec, 10));
			return ENTITIES.get(name ?? "") ?? match;
		},
	);
}

const ENTITIES = namedEntities();

/** 名称区分大小写。Latin-1 与希腊字母按码位连续，只列名字。 */
function namedEntities(): Map<string, string> {
	const map = new Map(
		Object.entries({
			amp: "&",
			AMP: "&",
			lt: "<",
			LT: "<",
			gt: ">",
			GT: ">",
			quot: '"',
			QUOT: '"',
			apos: "'",
			ndash: "–",
			mdash: "—",
			lsquo: "‘",
			rsquo: "’",
			sbquo: "‚",
			ldquo: "“",
			rdquo: "”",
			bdquo: "„",
			lsaquo: "‹",
			rsaquo: "›",
			hellip: "…",
			bull: "•",
			dagger: "†",
			prime: "′",
			trade: "™",
			euro: "€",
			ensp: " ",
			emsp: " ",
			thinsp: " ",
			zwj: "",
			zwnj: "",
			larr: "←",
			uarr: "↑",
			rarr: "→",
			darr: "↓",
			harr: "↔",
			rArr: "⇒",
			hArr: "⇔",
			minus: "−",
			radic: "√",
			infin: "∞",
			asymp: "≈",
			ne: "≠",
			equiv: "≡",
			le: "≤",
			ge: "≥",
			sum: "∑",
			prod: "∏",
			part: "∂",
			isin: "∈",
			forall: "∀",
			exist: "∃",
			lceil: "⌈",
			rceil: "⌉",
			lfloor: "⌊",
			rfloor: "⌋",
			check: "✓",
			OElig: "Œ",
			oelig: "œ",
			Scaron: "Š",
			scaron: "š",
		}),
	);
	const latin =
		"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
	for (const [i, name] of latin.split(" ").entries())
		map.set(name, String.fromCodePoint(0xa0 + i));
	map.set("shy", "");
	const greek =
		"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega";
	for (const [i, name] of greek.split(" ").entries()) {
		map.set(name, String.fromCodePoint(0x3b1 + i));
		if (name !== "sigmaf")
			map.set(
				name.charAt(0).toUpperCase() + name.slice(1),
				String.fromCodePoint(0x391 + i),
			);
	}
	return map;
}

/** 非法码点（0、代理区、超界）返回空串：宁可丢字，也不往正文里塞 NUL / 孤立代理。 */
function codePoint(value: number): string {
	if (value <= 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff))
		return "";
	return String.fromCodePoint(value);
}
