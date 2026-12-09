/** 与 pi-tui 的 parseKeyId 同一套词法：它先小写，再逐个剥修饰符，剩下的必须是一个认识的键名。 */
const KEY_MODIFIERS = ["shift", "alt", "ctrl", "super"];
const KEY_NAMES: readonly string[] = [
	"escape",
	"esc",
	"enter",
	"return",
	"tab",
	"space",
	"backspace",
	"delete",
	"insert",
	"clear",
	"home",
	"end",
	"pageup",
	"pagedown",
	"up",
	"down",
	"left",
	"right",
];
const FUNCTION_KEY = /^f(?:[1-9]|1[0-2])$/;
const KEY_SYMBOLS = "`-=[]\\;',./!@#$%^&*()_+|~{}:<>?";
export const SHORTCUT_OFF = "off";

export function isKeyId(value: string): boolean {
	let rest = value.toLowerCase();
	const seen: string[] = [];
	for (;;) {
		const modifier = KEY_MODIFIERS.find((name) => rest.startsWith(`${name}+`));
		if (modifier === undefined) break;
		// 重复的修饰符宿主也认不出来
		if (seen.includes(modifier)) return false;
		seen.push(modifier);
		rest = rest.slice(modifier.length + 1);
	}
	if (rest.length === 1)
		return /[a-z0-9]/.test(rest) || KEY_SYMBOLS.includes(rest);
	return KEY_NAMES.includes(rest) || FUNCTION_KEY.test(rest);
}
