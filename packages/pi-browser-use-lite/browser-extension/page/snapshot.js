/**
 * 页面快照采集。经典脚本，注入 MAIN world 后挂 globalThis.__piChromeSnapshotPage。
 */
(() => {
	const STATE_KEY = "__piSnapshotState";
	/** 同源 iframe 嵌套最多进 3 层。 */
	const MAX_FRAME_DEPTH = 3;
	const DISABLEABLE_TAGS = new Set([
		"button",
		"input",
		"select",
		"textarea",
		"option",
		"optgroup",
		"fieldset",
	]);
	/** 跳过整棵子树的标签。 */
	const SKIP_TAGS = new Set([
		"script",
		"style",
		"template",
		"noscript",
		"svg",
		"head",
	]);
	const ROLE_BY_TAG = {
		a: "link",
		button: "button",
		select: "combobox",
		textarea: "textbox",
		summary: "button",
		output: "status",
	};
	const ROLE_BY_INPUT = {
		button: "button",
		checkbox: "checkbox",
		file: "button",
		image: "button",
		radio: "radio",
		reset: "button",
		submit: "button",
	};
	/**
	 * 只表示版面结构的角色。它们没有可做的操作，名称又会取到整块正文。
	 * 自己能聚焦且文字短的仍列出：邮件列表的行就是这样点的。
	 */
	const STRUCTURE_ROLES = new Set(
		"main banner contentinfo navigation region complementary list listitem group presentation none generic article feed table rowgroup row cell gridcell columnheader rowheader document application form search toolbar tablist tabpanel menubar menu listbox tree grid figure img separator directory".split(
			" ",
		),
	);
	const NAV_ROLES = new Set([
		"banner",
		"navigation",
		"contentinfo",
		"complementary",
	]);
	const NAV_NAME =
		/(^|[-_ ])(nav|navbar|navigation|header|footer|sidebar|topbar)([-_ ]|$)/i;
	const CONTENT_AREA =
		"main,article,section,dialog,[role=main],[role=article],[role=dialog],[aria-modal=true]";
	/** 去掉导航后正文少于这个数，说明判断失准，改用整页正文。 */
	const MIN_CONTENT_CHARS = 40;
	/** 标在引用前。页面正文里的 `@name` 不带它，宿主不会误认。 */
	const REF_MARK = "\u2063@";
	const TEXT_LIMIT = 120;
	/** 下拉框列出的选项数。 */
	const MAX_OPTIONS = 12;
	/** 更长的行多半是整块布局容器，命中它说明不了是哪个控件。 */
	const ROW_TEXT_LIMIT = 600;
	/** 过滤词命中的行超过这个数，就不足以区分记录。 */
	const MAX_ROW_HITS = 10;

	/** 压缩空白。 */
	function normalize(value) {
		return String(value ?? "")
			.replace(/\s+/g, " ")
			.trim();
	}

	/** 压缩空白，截到上限。 */
	function compact(value, limit) {
		const text = normalize(value);
		return text.length > limit ? text.slice(0, limit) : text;
	}

	/** 顶层文档导航后计数器重置，用独立前缀隔开新旧 ref。 */
	function makeToken() {
		const [id] = crypto.getRandomValues(new Uint32Array(1));
		const value = id % 36 ** 4;
		return value.toString(36).padStart(4, "0");
	}

	/** 页面脚本状态挂在 globalThis，重复注入沿用同一份映射。 */
	function state() {
		let current = globalThis[STATE_KEY];
		if (!current?.docs) {
			current = {
				token: makeToken(),
				nextDoc: 1,
				docs: new WeakMap(),
				refOf: new WeakMap(),
				refs: new Map(),
			};
			globalThis[STATE_KEY] = current;
		}
		return current;
	}

	/** 每个 Document 一个短前缀；顶层文档序号 0，iframe 文档从 1 递增。 */
	function docRecord(doc, frameElement, parentDoc) {
		const current = state();
		let record = current.docs.get(doc);
		if (!record) {
			const ordinal = doc === document ? 0 : current.nextDoc++;
			record = {
				doc,
				prefix: `${current.token}${ordinal.toString(36)}`,
				frame: ordinal === 0 ? undefined : `f${ordinal.toString(36)}`,
				next: 0,
				frameElement: frameElement ?? null,
				parentDoc: parentDoc ?? null,
			};
			current.docs.set(doc, record);
		} else if (frameElement && record.frameElement !== frameElement) {
			record.frameElement = frameElement;
			record.parentDoc = parentDoc ?? null;
		}
		return record;
	}

	function childDocumentOf(frame) {
		try {
			return frame.contentDocument ?? frame.contentWindow?.document ?? null;
		} catch {
			return null;
		}
	}

	function documentIsLive(record) {
		if (record.doc === document) return true;
		const frame = record.frameElement;
		const parentDoc = record.parentDoc;
		if (!frame || !parentDoc) return false;
		if (frame.isConnected === false) return false;
		if (frame.ownerDocument && frame.ownerDocument !== parentDoc) return false;
		const parentRecord = state().docs.get(parentDoc);
		if (!parentRecord || !documentIsLive(parentRecord)) return false;
		return childDocumentOf(frame) === record.doc;
	}

	function elementIsLive(element, record) {
		if (element.isConnected === false) return false;
		if (element.ownerDocument && element.ownerDocument !== record.doc)
			return false;
		return documentIsLive(record);
	}

	function inputType(element) {
		return (element.getAttribute("type") || "text").toLowerCase();
	}

	function headingLevel(element) {
		const tag = element.tagName.toLowerCase();
		if (/^h[1-6]$/.test(tag)) return Number(tag.slice(1));
		return Number(element.getAttribute("aria-level") || 2);
	}

	function roleOf(element) {
		const explicit = element.getAttribute("role");
		if (explicit) return explicit.toLowerCase();
		const tag = element.tagName.toLowerCase();
		if (tag === "input") return ROLE_BY_INPUT[inputType(element)] ?? "textbox";
		if (tag === "a") return element.getAttribute("href") ? "link" : undefined;
		if (/^h[1-6]$/.test(tag)) return "heading";
		if (isEditable(element)) return "textbox";
		return ROLE_BY_TAG[tag];
	}

	function isHeading(element) {
		return roleOf(element) === "heading";
	}

	function isVisible(element) {
		if (element.hasAttribute("hidden")) return false;
		if (typeof element.checkVisibility === "function")
			return element.checkVisibility();
		const rect = element.getBoundingClientRect();
		return rect.width > 0 && rect.height > 0;
	}

	function isInteractive(element) {
		const role = roleOf(element);
		if (role && !STRUCTURE_ROLES.has(role)) return true;
		const tabindex = element.getAttribute("tabindex");
		if (tabindex === null || tabindex === "-1") return false;
		return normalize(staticText(element)).length <= TEXT_LIMIT;
	}

	/** 卡片上常有不占位置的空链接，只带一个标签。它点不到，可点的是旁边的标题链接。 */
	function isEmptyBox(element) {
		if (roleOf(element) !== "link" || normalize(staticText(element)))
			return false;
		const { width, height } = element.getBoundingClientRect();
		return width === 0 || height === 0;
	}

	/**
	 * 站点的页眉、导航、侧栏和页脚。标签和角色直接认；很多站点只有类名，
	 * 所以类名命中时还要求链接多、文字少，且不含标题和正文。
	 */
	function isNavArea(element) {
		const tag = element.tagName.toLowerCase();
		if (tag === "nav" || tag === "aside") return true;
		if (NAV_ROLES.has(element.getAttribute("role"))) return true;
		const named =
			tag === "header" ||
			tag === "footer" ||
			NAV_NAME.test(
				`${element.id ?? ""} ${element.getAttribute("class") ?? ""}`,
			);
		if (!named || element.closest?.(CONTENT_AREA)) return false;
		if (tag === "header" || tag === "footer") return true;
		return (
			element.querySelectorAll?.("a[href]").length >= 5 &&
			!element.querySelector(`h1,${CONTENT_AREA}`) &&
			element.textContent.length < 2000
		);
	}

	function isEditable(element) {
		return (
			element.isContentEditable ||
			element.getAttribute("contenteditable") === "true"
		);
	}

	function isField(element) {
		const tag = element.tagName.toLowerCase();
		if (tag === "textarea" || tag === "select") return true;
		if (tag === "input") {
			return !["button", "image", "reset", "submit"].includes(
				inputType(element),
			);
		}
		return isEditable(element);
	}

	function isPassword(element) {
		return (
			element.tagName.toLowerCase() === "input" &&
			inputType(element) === "password"
		);
	}

	/** 祖先元素的 textContent 也含 textarea 初值与嵌套编辑区的输入。 */
	function staticText(element) {
		if (
			!element ||
			isField(element) ||
			SKIP_TAGS.has(element.tagName.toLowerCase())
		)
			return "";
		if (!element.children.length) return element.textContent;
		let text = "";
		for (const child of element.childNodes) {
			if (child.nodeType === 3) text += child.textContent;
			else if (child.nodeType === 1) text += staticText(child);
		}
		return text;
	}

	function labelText(element) {
		const labels = element.labels;
		if (!labels) return "";
		const parts = [];
		for (const label of labels) {
			const text = compact(staticText(label), TEXT_LIMIT);
			if (text) parts.push(text);
		}
		return compact(parts.join(" "), TEXT_LIMIT);
	}

	function nameOf(element, text) {
		const doc = element.ownerDocument || document;
		const labelledBy = element.getAttribute("aria-labelledby");
		const labelledText = labelledBy
			? labelledBy
					.split(/\s+/)
					.map((id) => staticText(doc.getElementById?.(id)))
					.join(" ")
					.trim()
			: "";
		const ariaLabel = element.getAttribute("aria-label") || labelledText;
		const labels = labelText(element);
		const alt = element.getAttribute("alt");
		// 密码框不拿 placeholder、正文或输入值兜底，避免把敏感内容写进名字。
		if (isPassword(element))
			return compact(ariaLabel || alt || labels, TEXT_LIMIT);
		const placeholder = element.getAttribute("placeholder") || "";
		// 字段只用显式标签或占位提示，绝不回读输入值或可编辑正文。
		if (isField(element))
			return compact(ariaLabel || alt || labels || placeholder, TEXT_LIMIT);
		return compact(
			ariaLabel || alt || labels || placeholder || text,
			TEXT_LIMIT,
		);
	}

	/** iframe 里元素的视口偏移：逐层加上父文档里 frame 的盒子与 client 边框。 */
	function offsetOfRecord(record) {
		const docs = state().docs;
		let x = 0;
		let y = 0;
		let current = record;
		while (current && current.doc !== document) {
			const frame = current.frameElement;
			if (!frame) break;
			const rect = frame.getBoundingClientRect();
			x += rect.x + (frame.clientLeft || 0);
			y += rect.y + (frame.clientTop || 0);
			current = current.parentDoc ? docs.get(current.parentDoc) : null;
		}
		return { x, y };
	}

	function rectInTop(element, record) {
		const rect = element.getBoundingClientRect();
		const offset = offsetOfRecord(record);
		return {
			x: Math.round(rect.x + offset.x),
			y: Math.round(rect.y + offset.y),
			width: Math.round(rect.width),
			height: Math.round(rect.height),
		};
	}

	/** 顶层坐标落在屏内时，控件仍可能被某一层 iframe 的视口裁掉。 */
	function inViewport(element, record) {
		const rect = element.getBoundingClientRect();
		const frame = record.frameElement;
		const bounds = frame?.getBoundingClientRect();
		const width = frame?.clientWidth ?? bounds?.width ?? innerWidth;
		const height = frame?.clientHeight ?? bounds?.height ?? innerHeight;
		if (
			rect.x < 0 ||
			rect.y < 0 ||
			rect.x + rect.width > width ||
			rect.y + rect.height > height
		)
			return false;
		return !frame || inViewport(frame, state().docs.get(record.parentDoc));
	}

	/** 在窗口范围内，点击位置仍可能被内部滚动列表裁掉。 */
	function isScrolledOut(element) {
		const rect = element.getBoundingClientRect();
		const x = rect.x + rect.width / 2;
		const y = rect.y + rect.height / 2;
		const up = (node) => node.parentElement ?? node.getRootNode?.().host;
		for (let node = up(element); node; node = up(node)) {
			if (/^(body|html)$/i.test(node.tagName)) return false;
			if (
				!(
					node.scrollHeight > node.clientHeight ||
					node.scrollWidth > node.clientWidth
				)
			)
				continue;
			const box = node.getBoundingClientRect();
			if (
				x < box.x ||
				y < box.y ||
				x > box.x + box.width ||
				y > box.y + box.height
			)
				return true;
		}
		return false;
	}

	function bringIntoView(element, record) {
		if (inViewport(element, record) && !isScrolledOut(element)) return;
		element.scrollIntoView({
			block: "center",
			inline: "center",
			behavior: "instant",
		});
		if (record.frameElement)
			bringIntoView(record.frameElement, state().docs.get(record.parentDoc));
	}

	/** 掉出文档或所在 frame 已换页的元素不会再被点到，顺手清掉。 */
	function forgetDetached() {
		const current = state();
		for (const [ref, entry] of current.refs) {
			if (!elementIsLive(entry.element, entry.record)) {
				current.refs.delete(ref);
				if (current.refOf.get(entry.element) === ref)
					current.refOf.delete(entry.element);
			}
		}
	}

	function closestRow(element) {
		for (let row = element.parentElement; row; row = row.parentElement) {
			if (/^(TR|LI)$/i.test(row.tagName) || row.getAttribute("role") === "row")
				return row;
		}
	}

	/** 列表里的一条记录。卡片没有行键，所以不参与 {@link rowKey}。 */
	function closestRecord(element) {
		return (
			closestRow(element) ??
			element.parentElement?.closest?.("article,[role=article],[role=listitem]")
		);
	}

	// 虚拟列表会复用整行。优先取行键或首列，不让同一行的倒计时等状态污染标识。
	function rowKey(element) {
		const row = closestRow(element);
		return (
			row &&
			(row.getAttribute("data-id") ??
				row.getAttribute("data-row-key") ??
				(row.id || normalize(staticText(row.cells?.[0] ?? row))))
		);
	}

	/** 控件名不含过滤词、但所在行含有时，附上行文字。没有行结构就看按钮旁的文字。 */
	function matchRow(element, entry, rows) {
		const row = closestRecord(element);
		let text = row && rows.texts.get(row);
		if (row && text === undefined) {
			const parts = [];
			readText(row, parts);
			text = parts.join(" ");
			rows.texts.set(row, text);
		}
		if (!text || text.length > ROW_TEXT_LIMIT) text = entry.context;
		if (!text || text === entry.name || text === entry.text) return;
		const lower = text.toLowerCase();
		if (!rows.needles.some((needle) => lower.includes(needle))) return;
		rows.hits.add(row ?? element.parentElement);
		entry.row = compact(text, TEXT_LIMIT);
	}

	// A row label is context, not part of the accessible name. Prefer the
	// first table cell, or plain text next to a button in a small row.
	function buttonContext(element) {
		if (roleOf(element) !== "button") return;
		const parent = element.parentElement;
		if (!parent) return;
		const cell = parent.closest?.("td,th");
		const first = cell?.parentElement?.cells?.[0];
		const root = first && first !== cell ? first : parent;
		if (
			!/^(DIV|LI|TD|TH|P)$/i.test(root.tagName) ||
			root.childNodes.length > 12 ||
			root.hasAttribute("hidden") ||
			root.getAttribute("aria-hidden") === "true" ||
			isEditable(root) ||
			!isVisible(root)
		)
			return;
		const parts = [];
		for (const node of root.childNodes) {
			if (node === element) continue;
			if (node.nodeType === 3) parts.push(node.textContent);
			else if (
				node.nodeType === 1 &&
				/^(SPAN|B|STRONG|SMALL)$/i.test(node.tagName) &&
				!node.children.length &&
				!isInteractive(node) &&
				!isField(node) &&
				node.getAttribute("aria-hidden") !== "true" &&
				isVisible(node)
			)
				parts.push(node.textContent);
		}
		return compact(parts.join(" "), 60) || undefined;
	}

	function identity(element) {
		const text = staticText(element);
		return JSON.stringify([
			roleOf(element),
			nameOf(element, text),
			text,
			rowKey(element),
			buttonContext(element),
			...["id", "name", "type", "href", "formaction", "data-id"].map((key) =>
				element.getAttribute(key),
			),
			element.form?.action,
			element.options &&
				Array.from(element.options, (o) => [o.label, o.value, o.disabled]),
		]);
	}

	// 只在页面内比对，不把原值放入快照或日志。密码只比较有无内容。
	function draftGuard(element) {
		if (!isField(element)) return undefined;
		const read = () => {
			if (
				isPassword(element) ||
				/^(current|new)-password$/.test(element.autocomplete)
			)
				return !!element.value;
			if (isEditable(element)) return element.innerHTML ?? element.textContent;
			return element.value;
		};
		const initial = read();
		return () => initial === read();
	}

	/** 只回布尔。编辑器会把换行拆成段落，所以压缩空白后再比。 */
	function holdsText(element, text) {
		return isEditable(element)
			? normalize(element.textContent) === normalize(text)
			: element.value === text;
	}

	function sameTarget(entry) {
		return (
			entry.form === entry.element.form &&
			entry.identity === identity(entry.element)
		);
	}

	function refFor(element, record, observe) {
		const current = state();
		const known = current.refOf.get(element);
		if (known) {
			const entry = current.refs.get(known);
			if (
				entry &&
				entry.element === element &&
				entry.record.doc === record.doc &&
				sameTarget(entry) &&
				!(observe && entry.unchanged?.() === false)
			)
				return known;
			current.refs.delete(known);
			current.refOf.delete(element);
			if (entry && entry.element === element) current.refs.delete(known);
		}
		record.next += 1;
		const ref = `${record.prefix}e${record.next}`;
		current.refOf.set(element, ref);
		current.refs.set(ref, {
			element,
			record,
			form: element.form,
			identity: identity(element),
			unchanged: draftGuard(element),
		});
		return ref;
	}

	function isFilled(element, tag) {
		if (tag === "input" || tag === "textarea" || tag === "select") {
			const value = element.value;
			if (typeof value === "string") return value.length > 0;
			return (element.getAttribute("value") ?? "").length > 0;
		}
		return normalize(element.textContent).length > 0;
	}

	/** 字段状态只给布尔与类型，绝不回传输入值。 */
	function fieldState(element) {
		const tag = element.tagName.toLowerCase();
		const type = tag === "input" ? inputType(element) : undefined;
		const role = roleOf(element);
		const state = {};
		if (tag === "input") state.type = type;
		if (
			(tag === "input" && (type === "checkbox" || type === "radio")) ||
			role === "checkbox" ||
			role === "radio" ||
			role === "switch"
		) {
			state.checked =
				element.checked === true ||
				element.getAttribute("aria-checked") === "true";
		}
		if (
			DISABLEABLE_TAGS.has(tag) ||
			typeof element.disabled === "boolean" ||
			element.getAttribute("aria-disabled") !== null ||
			element.hasAttribute?.("disabled") === true
		) {
			state.disabled =
				element.disabled === true ||
				element.getAttribute("aria-disabled") === "true" ||
				element.hasAttribute?.("disabled") === true;
		}
		if (tag === "option" || element.getAttribute("aria-selected") !== null) {
			state.selected =
				element.selected === true ||
				element.getAttribute("aria-selected") === "true";
		}
		if (element.getAttribute("aria-expanded") !== null || tag === "details") {
			state.expanded =
				tag === "details"
					? element.open === true
					: element.getAttribute("aria-expanded") === "true";
		}
		if (isField(element) && type !== "checkbox" && type !== "radio")
			state.filled = isFilled(element, tag);
		return state;
	}

	function hrefOf(element, record) {
		const raw = element.getAttribute?.("href");
		if (!raw) return undefined;
		try {
			const base =
				record.doc?.baseURI ??
				(typeof location !== "undefined" ? location.href : "");
			return compact(base ? new URL(raw, base).href : raw, 240);
		} catch {
			return compact(raw, 240);
		}
	}

	function readElement(element, record, light, observe, hrefs) {
		const tag = element.tagName.toLowerCase();
		const role = roleOf(element);
		// Status output can contain hidden markup and form fields. Use the
		// same visible-text rules as body extraction, never the field value.
		const parts = [];
		if (tag === "output" && !isField(element)) readText(element, parts);
		// 对话框的正文就是它的内容，另有读取途径，不当名称重复一遍。
		const text = /^(alert)?dialog$/.test(role)
			? ""
			: compact(
					tag === "output" ? parts.join(" ") : staticText(element),
					TEXT_LIMIT,
				);
		const out = {
			ref: refFor(element, record, observe),
			tag,
			role,
			name: nameOf(element, text),
			text,
		};
		const context = buttonContext(element);
		if (context) out.context = context;
		if (hrefs && (role === "link" || tag === "a")) {
			const href = hrefOf(element, record);
			if (href) out.href = href;
		}
		if (record.frame) out.frame = record.frame;
		if (tag === "select" && element.options) {
			out.choice = compact(
				Array.from(element.selectedOptions ?? [], (o) => o.label).join(", "),
				TEXT_LIMIT,
			);
			out.options = optionList(element);
		}
		if (!light) out.rect = rectInTop(element, record);
		return Object.assign(out, fieldState(element));
	}

	function isFrameTag(tag) {
		return tag === "iframe" || tag === "frame";
	}

	function visitFrame(element, doc, depth, ctx, frames) {
		if (depth >= MAX_FRAME_DEPTH) return;
		const childDoc = childDocumentOf(element);
		if (!childDoc) {
			ctx.blocked.push(element);
			return;
		}
		const record = docRecord(childDoc, element, doc);
		frames.push({ doc: childDoc, record });
	}

	/**
	 * 先序遍历可见子树。隐藏子树整棵跳过，与 Chrome 的可见性一致。
	 * 有影子树就先走影子树：组件把内容放在 shadow root 里，不进去只能看到空壳。
	 * 关闭的 shadow root 读出来是 null，静默跳过。
	 * 同源 iframe 先记下，当前文档走完再按文档顺序进子文档，保证顶层优先。
	 */
	function walkChildren(root, doc, depth, record, ctx, frames, inNav = false) {
		for (const child of root.children ?? []) {
			if (child.nodeType !== 1) continue;
			const tag = child.tagName.toLowerCase();
			if (SKIP_TAGS.has(tag)) continue;
			if (!isVisible(child)) continue;
			const nav = ctx.markRows && (inNav || isNavArea(child));
			if (isFrameTag(tag)) visitFrame(child, doc, depth, ctx, frames);
			const native = tag === "dialog" && child.matches?.(":modal") === true;
			if (native || child.getAttribute("aria-modal") === "true")
				ctx.modals.push({ element: child, native });
			if (!ctx.light && isHeading(child))
				ctx.headings.push({
					level: headingLevel(child),
					text: compact(staticText(child), TEXT_LIMIT),
				});
			if (isInteractive(child) && !isEmptyBox(child)) {
				const entry = readElement(
					child,
					record,
					ctx.light,
					ctx.observe,
					ctx.hrefs,
				);
				if (tag !== "output" || entry.text || entry.name) {
					if (ctx.rows) matchRow(child, entry, ctx.rows);
					if (ctx.markRows && closestRecord(child)) entry.inRow = true;
					if (nav) entry.nav = true;
					ctx.elements.push(entry);
					ctx.nodes.push({ element: child, record });
				}
			}
			if (isEditable(child)) continue;
			if (child.shadowRoot)
				walkChildren(child.shadowRoot, doc, depth, record, ctx, frames, nav);
			walkChildren(child, doc, depth, record, ctx, frames, nav);
		}
	}

	/**
	 * 收集可见正文。
	 * @param {object} [options]
	 * @param {boolean} [options.lines] 块级元素各占一行
	 * @param {boolean} [options.grouped] 保留记录边界，不用页面文字充当分隔符
	 * @param {Element} [options.main] 只读它，外加各处的状态和警告
	 * @param {boolean} [options.content] 跳过站点导航区
	 * @param {object} [options.outline] 文档记录。给了就标出标题级别和标题链接的引用
	 */
	function readText(element, parts, options = {}) {
		const { lines, main, content, outline } = options;
		// children 只有元素。文本节点只在 childNodes 里。
		for (const child of element.childNodes ?? []) {
			if (child.nodeType === 3) {
				if (main) continue;
				const text = normalize(child.textContent);
				if (text) parts.push(text);
				continue;
			}
			if (child.nodeType !== 1) continue;
			const tag = child.tagName.toLowerCase();
			if (SKIP_TAGS.has(tag)) continue;
			if (isFrameTag(tag)) continue;
			if (!isVisible(child)) continue;
			// 表单控件与可编辑正文不把输入内容并进页面正文。
			if (isField(child)) continue;
			if (content && isNavArea(child)) continue;
			// 保存结果可能在 main 外的 output 或实时状态区。
			if (
				main &&
				child !== main &&
				!["status", "alert"].includes(roleOf(child))
			) {
				if (child.shadowRoot) readText(child.shadowRoot, parts, options);
				readText(child, parts, options);
				continue;
			}
			const inner = main ? { ...options, main: undefined } : options;
			const heading = outline && isHeading(child);
			const record =
				options.grouped &&
				(/^(li|tr|article|section)$/.test(tag) ||
					/^(listitem|row|article)$/.test(roleOf(child)));
			const block =
				heading ||
				(lines &&
					/^(p|div|li|section|article|h[1-6]|tr|br|pre|blockquote)$/.test(tag));
			const target = record ? [] : parts;
			if (record) parts.push(target);
			if (block) target.push("\n");
			if (heading) target.push("#".repeat(Math.min(headingLevel(child), 6)));
			if (child.shadowRoot) readText(child.shadowRoot, target, inner);
			readText(child, target, inner);
			if (heading) {
				const link =
					child.closest?.("a[href]") ?? child.querySelector?.("a[href]");
				if (link) target.push(REF_MARK + refFor(link, outline));
			}
			if (block) target.push("\n");
		}
	}

	function joinLines(parts) {
		return (
			parts
				.join(" ")
				.replace(/ *\n[ \n]*/g, "\n")
				// 骨架屏里的空标题。
				.replace(/^#+$\n?/gm, "")
				.trim()
		);
	}

	// 记录里的子记录单独成段，父记录两侧的文字也不能隔着它拼接。
	function textBlocks(parts, blocks, record = false) {
		let start = 0;
		function flush(end) {
			if (end <= start) return;
			const text = joinLines(parts.slice(start, end));
			if (text) blocks.push({ text, record });
		}
		for (const [index, part] of parts.entries()) {
			if (!Array.isArray(part)) continue;
			flush(index);
			textBlocks(part, blocks, true);
			start = index + 1;
		}
		flush(parts.length);
	}

	function findMain(node) {
		for (const child of node.children ?? []) {
			if (child.nodeType !== 1) continue;
			const tag = child.tagName.toLowerCase();
			if (tag === "main" || child.getAttribute("role") === "main") return child;
			const nested = findMain(child);
			if (nested) return nested;
		}
		return null;
	}

	function contentRoot(doc, mainOnly) {
		const body = doc.body;
		if (body === null || !mainOnly) return body;
		return findMain(body) ?? body;
	}

	function processDocument(doc, depth, record, ctx, parts) {
		const root = contentRoot(doc, ctx.main);
		const frames = [];
		if (root !== null && !isEditable(root)) {
			if (parts) {
				if (ctx.lines && !ctx.grouped) parts.push("\n");
				const read = (content) => {
					const own = [];
					readText(doc.body, own, {
						lines: ctx.lines,
						grouped: ctx.grouped,
						main: root === doc.body ? undefined : root,
						outline: ctx.outline ? record : undefined,
						content,
					});
					if (!ctx.grouped) return own;
					const blocks = [];
					textBlocks(own, blocks);
					return blocks;
				};
				let own = read(ctx.content);
				if (
					ctx.content &&
					own.reduce(
						(size, item) => size + (ctx.grouped ? item.text : item).length,
						0,
					) < MIN_CONTENT_CHARS
				)
					own = read(false);
				for (const part of own) parts.push(part);
			}
			walkChildren(root, doc, depth, record, ctx, frames);
		}
		for (const frame of frames)
			processDocument(frame.doc, depth + 1, frame.record, ctx, parts);
	}

	/**
	 * 控件是否被模态框挡住。原生 :modal 之外的内容必定不可操作。
	 * aria-modal 只是声明，下拉层等常挂在框外，所以还要有隐藏标记或命中测试作证。
	 */
	function isBehind({ element, record }, modals) {
		const docs = new Set();
		let hidden = false;
		let node = element;
		let current = record;
		while (node && current) {
			docs.add(current.doc);
			for (; node; node = node.parentElement ?? node.getRootNode?.().host) {
				if (modals.some((modal) => modal.element === node)) return false;
				hidden ||=
					node.getAttribute("aria-hidden") === "true" ||
					node.hasAttribute("inert");
			}
			node = current.frameElement;
			current = state().docs.get(current.parentDoc);
		}
		const covering = modals.filter((modal) =>
			docs.has(modal.element.ownerDocument),
		);
		if (covering.length === 0) return false;
		if (hidden || covering.some((modal) => modal.native)) return true;
		if (!inViewport(element, record)) return false;
		const rect = rectInTop(element, record);
		return !isHit(element, record, {
			x: rect.x + rect.width / 2,
			y: rect.y + rect.height / 2,
		});
	}

	function collect(options = {}) {
		const light = options?.light === true;
		const wantsText = !light || options.text === true;
		forgetDetached();
		const headers = {
			headings: [],
			elements: [],
			blocked: [],
			light,
			lines: options.lines,
			grouped: !!options.grouped,
			main: options.main === true,
			content: options.content === true,
			outline: options.outline === true,
			observe: options.observe ?? !light,
			hrefs: options.hrefs === true,
			nodes: [],
			modals: [],
			markRows: options.markRows === true,
			rows: options.rows && {
				needles: options.rows,
				texts: new Map(),
				hits: new Set(),
			},
		};
		const parts = wantsText ? [] : null;
		const topRecord = docRecord(document);
		const payload = { title: document.title, url: location.href };
		// 在观察更新 ref 前使用原草稿保护。仅返回变化，不返回值。
		const entry = options.fieldRef && state().refs.get(options.fieldRef);
		if (
			entry?.unchanged &&
			sameTarget(entry) &&
			!isPassword(entry.element) &&
			!/password/i.test(entry.element.autocomplete ?? "")
		) {
			payload.fieldChanged = !entry.unchanged();
			if (typeof options.fieldText === "string")
				payload.fieldMatches = holdsText(entry.element, options.fieldText);
			// 值就是刚填的，不算别人改过。换引用会在下次点击时误报成增删。
			if (payload.fieldMatches) entry.unchanged = draftGuard(entry.element);
		}
		processDocument(document, 0, topRecord, headers, parts);
		if (headers.rows?.hits.size > MAX_ROW_HITS)
			for (const element of headers.elements) delete element.row;
		if (headers.modals.length > 0) {
			let behind = 0;
			for (const [index, node] of headers.nodes.entries()) {
				if (!isBehind(node, headers.modals)) continue;
				headers.elements[index].behind = true;
				behind++;
			}
			if (behind > 0 && options.lines) {
				const modalParts = [];
				readText(headers.modals.at(-1).element, modalParts, { lines: true });
				payload.modalText = joinLines(modalParts);
			}
		}
		if (!light) payload.headings = headers.headings;
		payload.elements = headers.elements;
		if (parts && headers.grouped) {
			// 单段内的空白行已经由 joinLines 合并。全文和筛选以同一种空行标记边界。
			payload.bodyText = parts.map((block) => block.text).join("\n\n");
			if (options.grouped === "filter")
				payload.records = parts.map((block) => block.record);
		} else if (wantsText)
			payload.bodyText = options.lines ? joinLines(parts) : parts.join(" ");
		payload.blockedFrames = headers.blocked.length;
		if (headers.blocked.length > 0) {
			state().blocked = headers.blocked;
			payload.frames = headers.blocked.map((frame) => {
				const { x, y } = frameBox(frame);
				const { width, height } = frame.getBoundingClientRect();
				return { x, y, width, height };
			});
		}
		payload.token = state().token;
		return payload;
	}

	function collectFrameElements(root) {
		const frames = [];
		const visit = (node) => {
			for (const child of node.children ?? []) {
				if (child.nodeType !== 1) continue;
				const tag = child.tagName.toLowerCase();
				if (SKIP_TAGS.has(tag)) continue;
				if (isFrameTag(tag)) frames.push(child);
				if (child.shadowRoot) visit(child.shadowRoot);
				visit(child);
			}
		};
		visit(root);
		return frames;
	}

	/** 同源子文档按顶层优先、文档顺序深度优先逐个交给回调。 */
	function walkFrameDocs(doc, depth, visit) {
		if (depth >= MAX_FRAME_DEPTH || doc.body === null) return;
		for (const frame of collectFrameElements(doc.body)) {
			const childDoc = childDocumentOf(frame);
			if (!childDoc) continue;
			const record = docRecord(childDoc, frame, doc);
			visit(childDoc, record);
			walkFrameDocs(childDoc, depth + 1, visit);
		}
	}

	/** ref 优先于 selector；selector 只走 light tree，但会按顶层优先找同源 iframe。 */
	function locate({ ref, selector } = {}) {
		if (ref) {
			const current = state();
			const entry = current.refs.get(ref);
			if (
				!entry ||
				!elementIsLive(entry.element, entry.record) ||
				!sameTarget(entry)
			) {
				// 元素已经被换掉：旧坐标落在别的元素上，静默点下去就是错的动作。
				if (entry) {
					current.refs.delete(ref);
					if (current.refOf.get(entry.element) === ref)
						current.refOf.delete(entry.element);
				}
				throw new Error(`ref ${ref} is stale; take a new snapshot`);
			}
			return entry;
		}
		const topRecord = docRecord(document);
		const direct = document.querySelector(selector);
		if (direct) return { element: direct, record: topRecord };
		let found = null;
		walkFrameDocs(document, 0, (doc, record) => {
			if (found) return;
			const candidate = doc.querySelector(selector);
			if (candidate) found = { element: candidate, record };
		});
		if (found) return found;
		throw new Error(
			`selector matched no element: ${selector}; shadow DOM content needs a ref from the snapshot`,
		);
	}

	/** 把 ref 或 selector 解成页面里的真实 DOM 节点，滚动与上传直接调用。 */
	function resolve(target) {
		return locate(target).element;
	}

	/** 逐层核对这个点实际命中的元素，不能只检查矩形。 */
	function isHit(element, record, point) {
		const offset = offsetOfRecord(record);
		let expected = element;
		while (expected) {
			const root = expected.getRootNode?.() ?? record.doc;
			const hit = root.elementFromPoint(point.x - offset.x, point.y - offset.y);
			if (hit !== expected && !expected.contains?.(hit)) return false;
			expected = root.host;
		}
		return (
			!record.frameElement ||
			isHit(record.frameElement, state().docs.get(record.parentDoc), point)
		);
	}

	/** 最近一次采集里进不去的 iframe，由调试器接着读。 */
	function blockedFrame(index) {
		return state().blocked?.[index];
	}

	/** iframe 内容区在本窗口的位置。给了点就核对那里露出来的确实是它。 */
	function frameBox(frame, point) {
		if (!frame.isConnected) throw new Error("frame is gone");
		const record = state().docs.get(frame.ownerDocument) ?? docRecord(document);
		const rect = rectInTop(frame, record);
		return {
			x: rect.x + (frame.clientLeft || 0),
			y: rect.y + (frame.clientTop || 0),
			view: { width: innerWidth, height: innerHeight },
			covered: point ? !isHit(frame, record, point) : false,
		};
	}

	/**
	 * 在原生下拉框里选一项。它的列表由系统画，点开后页面收不到输入，
	 * 只能直接改选中项并补发事件。自绘的下拉框只找出选项，由调用方去点。
	 * 不是下拉框时返回 null。
	 */
	function choose({ text, opened, ...target }) {
		const entry = locate(target);
		const { element } = entry;
		if (element.tagName !== "SELECT")
			return isPicker(element) ? findOption(entry, text, opened) : null;
		if (element.disabled) throw new Error("the dropdown is disabled");
		const options = Array.from(element.options);
		const wanted = normalize(text).toLowerCase();
		const label = (option) => normalize(option.label);
		const matches = (test) => options.filter((option) => test(option));
		const exact = matches((option) => label(option).toLowerCase() === wanted);
		const partial = matches((option) =>
			label(option).toLowerCase().includes(wanted),
		);
		const [option] = [
			exact,
			matches((candidate) => candidate.value === text),
			wanted && partial.length === 1 ? partial : [],
		].flat();
		if (!option || option.disabled)
			throw new Error(
				`no ${option ? "enabled " : ""}option "${text}"; options: ${optionList(element)}`,
			);
		if (element.multiple) option.selected = true;
		else element.selectedIndex = option.index;
		element.focus();
		for (const type of ["input", "change"])
			element.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
		// 是我们选的，不算别人改过，引用照旧。
		if (entry.unchanged) entry.unchanged = draftGuard(element);
		return { option: label(option) };
	}

	/** 只能选、不能打字的自绘下拉框。能打字的照常输入，由页面筛选。 */
	function isPicker(element) {
		if (
			roleOf(element) !== "combobox" &&
			element.getAttribute("aria-haspopup") !== "listbox"
		)
			return false;
		if (isEditable(element)) return false;
		return isField(element)
			? element.readOnly === true
			: !element.querySelector?.("input:not([readonly]),textarea");
	}

	/** 选项列表常挂在 body 末尾。有 aria-controls 就只认它，否则等点开后认看得见的。 */
	function findOption({ element, record }, text, opened) {
		const root = element.getRootNode?.() ?? record.doc;
		const ids = `${element.getAttribute("aria-controls") ?? ""} ${element.getAttribute("aria-owns") ?? ""}`;
		const lists = ids
			.split(/\s+/)
			.map(
				(id) =>
					id && (root.getElementById?.(id) ?? record.doc.getElementById(id)),
			)
			.filter(Boolean);
		const expanded = element.getAttribute("aria-expanded") === "true";
		const within = lists.length
			? lists
			: opened || expanded
				? [...new Set([record.doc, root])]
				: [];
		const label = (option) =>
			normalize(option.getAttribute("aria-label") || option.textContent);
		const visible = within
			.flatMap((list) => [...list.querySelectorAll('[role="option"]')])
			.filter((option) => {
				const { width, height } = option.getBoundingClientRect();
				return width > 0 && height > 0 && isVisible(option);
			});
		const wanted = normalize(text).toLowerCase();
		const named = visible.map((option) => [option, label(option)]);
		const exact = named.filter(([, name]) => name.toLowerCase() === wanted);
		const partial = named.filter(
			([, name]) => wanted && name.toLowerCase().includes(wanted),
		);
		const hits = exact.length ? exact : partial;
		const [hit] = hits;
		if (hits.length !== 1 || hit[0].getAttribute("aria-disabled") === "true")
			return { custom: true, options: listed(named.map(([, name]) => name)) };
		return {
			custom: true,
			ref: refFor(hit[0], record, false),
			option: hit[1],
		};
	}

	function optionList(element) {
		return listed(Array.from(element.options, (o) => normalize(o.label)));
	}

	function listed(labels) {
		const shown = labels.slice(0, MAX_OPTIONS).map((l) => compact(l, 40));
		const more = labels.length - shown.length;
		return shown.join(" · ") + (more > 0 ? ` · +${more} more` : "");
	}

	/** 深查一个元素。ref 优先于 selector；`scroll` 让指针动作先把元素带进视口。 */
	function inspect({ ref, selector, scroll, point, replacing } = {}) {
		const { element, record, unchanged } = locate({ ref, selector });
		// 鼠标移动本身可能弹出遮罩，按下前再核对一次。
		if (point && !isHit(element, record, point))
			throw new Error("target moved or covered; take a new snapshot");
		if (replacing) {
			const root = element.getRootNode?.() ?? record.doc;
			if (root.activeElement !== element || unchanged?.() === false)
				throw new Error(
					"field changed or lost focus; take a new snapshot before replacing",
				);
		}
		if (scroll === "center")
			element.scrollIntoView({
				block: "center",
				inline: "center",
				behavior: "instant",
			});
		else if (scroll) bringIntoView(element, record);
		return {
			title: document.title,
			url: location.href,
			element: readElement(
				element,
				record,
				false,
				!scroll && !point && !replacing,
			),
		};
	}

	globalThis.__piChromeSnapshotPage = {
		blockedFrame,
		choose,
		collect,
		frameBox,
		inspect,
		resolve,
	};
})();
