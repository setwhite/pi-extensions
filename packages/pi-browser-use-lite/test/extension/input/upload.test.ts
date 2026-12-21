import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { extensionUrl, stubChrome, uninstallChrome } from "./chrome-stub.ts";

const { releaseAll } = (await import(extensionUrl("input/debugger.js"))) as {
	releaseAll: () => Promise<void>;
};

interface UploadModule {
	upload: (params: Record<string, unknown>) => Promise<{ uploaded: string[] }>;
}

const { upload } = (await import(
	extensionUrl("input/upload.js")
)) as UploadModule;

type FakeInput = {
	tagName: string;
	getAttribute: (name: string) => string | null;
	click: ReturnType<typeof vi.fn>;
};

function fakeInput(type: string): FakeInput {
	return {
		tagName: "INPUT",
		getAttribute: (name) => (name === "type" ? type : null),
		click: vi.fn(),
	};
}

type PageOptions = {
	inputs?: FakeInput[];
	resolve?: (locator: { ref?: string; selector?: string }) => unknown;
};

/** 在假页面上下文里跑 Runtime.evaluate 的表达式，并按 CDP 的形状包装 page_error。 */
function pageEvaluate(options: PageOptions = {}) {
	const inputs = options.inputs ?? [];
	return (expression: string) => {
		try {
			return runInNewContext(expression, {
				document: {
					querySelectorAll: (selector: string) =>
						selector === 'input[type="file"]' ? inputs : [],
				},
				__piChromeSnapshotPage: { resolve: options.resolve },
			});
		} catch (error) {
			const message = (error as { message?: unknown })?.message;
			throw new Error(`page_error: ${String(message ?? error).split("\n")[0]}`);
		}
	};
}

afterEach(() => {
	vi.useRealTimers();
	uninstallChrome();
});

it("AC2: 点击触发 file chooser 后按路径调 DOM.setFileInputFiles", async () => {
	const file = fakeInput("file");
	const stub = stubChrome({
		evaluate: pageEvaluate({ inputs: [file] }),
	});

	const uploading = upload({
		tabId: 101,
		paths: ["/tmp/a.txt", "/tmp/b.txt"],
		timeoutMs: 1000,
	});
	setTimeout(() => {
		stub.emit({ tabId: 101 }, "Page.fileChooserOpened", {
			backendNodeId: 7,
			mode: "selectMultiple",
		});
	}, 0);

	const result = await uploading;

	expect(file.click).toHaveBeenCalledTimes(1);
	expect(result).toEqual({ uploaded: ["/tmp/a.txt", "/tmp/b.txt"] });
	expect(stub.calls.map((call) => call.method)).toEqual([
		"Page.enable",
		"Page.setInterceptFileChooserDialog",
		"Runtime.evaluate",
		"DOM.setFileInputFiles",
		"Page.setInterceptFileChooserDialog",
	]);
	expect(
		stub.calls.find((call) => call.method === "DOM.setFileInputFiles")?.params,
	).toEqual({ backendNodeId: 7, files: ["/tmp/a.txt", "/tmp/b.txt"] });
	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
	expect(stub.debugger.onEvent.removeListener).toHaveBeenCalled();
});

it("AC3: 没等到 file chooser 时抛超时错误并关掉拦截", async () => {
	const stub = stubChrome({ evaluate: () => true });

	await expect(
		upload({ tabId: 102, paths: ["/tmp/a.txt"], timeoutMs: 20 }),
	).rejects.toThrow("timeout: no file chooser opened within 20ms");

	expect(stub.calls.at(-1)).toMatchObject({
		method: "Page.setInterceptFileChooserDialog",
		params: { enabled: false },
	});
	expect(stub.debugger.onEvent.removeListener).toHaveBeenCalled();
});

it("交付物: 页面没有文件输入时抛 page_error", async () => {
	const stub = stubChrome({ evaluate: pageEvaluate() });

	await expect(
		upload({ tabId: 103, paths: ["/tmp/a.txt"], timeoutMs: 1000 }),
	).rejects.toThrow("page_error: page has no input[type=file]");

	expect(
		stub.calls.filter((call) => call.method === "DOM.setFileInputFiles"),
	).toHaveLength(0);
	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
});

it("省略定位且页面有多个文件输入时拒绝并提示传 ref 或 selector", async () => {
	const first = fakeInput("file");
	const second = fakeInput("file");
	const stub = stubChrome({
		evaluate: pageEvaluate({ inputs: [first, second] }),
	});

	await expect(
		upload({ tabId: 109, paths: ["/tmp/a.txt"], timeoutMs: 1000 }),
	).rejects.toThrow(
		"page_error: page has 2 input[type=file]; pass ref or selector to choose one",
	);

	expect(first.click).not.toHaveBeenCalled();
	expect(second.click).not.toHaveBeenCalled();
	expect(
		stub.calls.filter((call) => call.method === "DOM.setFileInputFiles"),
	).toHaveLength(0);
	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
});

it("用 ref 定位多个输入里的目标并点击它", async () => {
	const first = fakeInput("file");
	const second = fakeInput("file");
	const resolve = vi.fn(({ ref }: { ref?: string }) => {
		if (ref === "e2") return second;
		throw new Error(`ref ${ref} is stale; take a new snapshot`);
	});
	const stub = stubChrome({
		evaluate: pageEvaluate({ inputs: [first, second], resolve }),
	});

	const uploading = upload({
		tabId: 110,
		paths: ["/tmp/a.txt"],
		timeoutMs: 1000,
		ref: "e2",
	});
	setTimeout(() => {
		stub.emit({ tabId: 110 }, "Page.fileChooserOpened", {
			backendNodeId: 9,
		});
	}, 0);

	await expect(uploading).resolves.toEqual({ uploaded: ["/tmp/a.txt"] });
	expect(resolve).toHaveBeenCalledWith({ ref: "e2" });
	expect(first.click).not.toHaveBeenCalled();
	expect(second.click).toHaveBeenCalledTimes(1);
});

it("用 selector 定位目标输入并原样交给快照解析", async () => {
	const first = fakeInput("file");
	const second = fakeInput("file");
	const resolve = vi.fn(() => second);
	const stub = stubChrome({
		evaluate: pageEvaluate({ inputs: [first, second], resolve }),
	});

	const uploading = upload({
		tabId: 111,
		paths: ["/tmp/a.txt"],
		timeoutMs: 1000,
		selector: "#avatar",
	});
	setTimeout(() => {
		stub.emit({ tabId: 111 }, "Page.fileChooserOpened", {
			backendNodeId: 11,
		});
	}, 0);

	await expect(uploading).resolves.toEqual({ uploaded: ["/tmp/a.txt"] });
	expect(resolve).toHaveBeenCalledWith({ selector: "#avatar" });
	expect(first.click).not.toHaveBeenCalled();
	expect(second.click).toHaveBeenCalledTimes(1);
});

it("定位解析失败时把 page_error 传出去并关掉拦截", async () => {
	const file = fakeInput("file");
	const stub = stubChrome({
		evaluate: pageEvaluate({
			inputs: [file],
			resolve: () => {
				throw new Error("ref e9 is stale; take a new snapshot");
			},
		}),
	});

	await expect(
		upload({
			tabId: 112,
			paths: ["/tmp/a.txt"],
			timeoutMs: 1000,
			ref: "e9",
		}),
	).rejects.toThrow("page_error: ref e9 is stale; take a new snapshot");

	expect(file.click).not.toHaveBeenCalled();
	expect(
		stub.calls.filter((call) => call.method === "DOM.setFileInputFiles"),
	).toHaveLength(0);
	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
});

it("定位到的元素不是文件输入时拒绝并提示", async () => {
	const text = fakeInput("text");
	const stub = stubChrome({
		evaluate: pageEvaluate({
			inputs: [text],
			resolve: () => text,
		}),
	});

	await expect(
		upload({
			tabId: 113,
			paths: ["/tmp/a.txt"],
			timeoutMs: 1000,
			selector: "#name",
		}),
	).rejects.toThrow(
		"page_error: target selector #name is not input[type=file]; pass the ref or selector of a file input",
	);

	expect(text.click).not.toHaveBeenCalled();
	expect(
		stub.calls.filter((call) => call.method === "DOM.setFileInputFiles"),
	).toHaveLength(0);
	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
});

it("bad_args: 路径为空或缺 timeoutMs 时抛错且不发 CDP", async () => {
	const stub = stubChrome();

	await expect(upload({ tabId: 104, paths: [] })).rejects.toThrow(
		"bad_args: paths",
	);
	await expect(upload({ tabId: 104, paths: ["/tmp/a.txt"] })).rejects.toThrow(
		"bad_args: timeoutMs",
	);
	await expect(
		upload({ tabId: 104, paths: [""], timeoutMs: 1000 }),
	).rejects.toThrow("bad_args: every path");
	await expect(
		upload({
			tabId: 104,
			paths: ["/tmp/a.txt"],
			timeoutMs: 1000,
			ref: 42,
		}),
	).rejects.toThrow("bad_args: ref must be a string");
	await expect(
		upload({
			tabId: 104,
			paths: ["/tmp/a.txt"],
			timeoutMs: 1000,
			selector: null,
		}),
	).rejects.toThrow("bad_args: selector must be a string");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("交付物: 别的标签的 file chooser 事件不算数", async () => {
	vi.useFakeTimers();
	const stub = stubChrome({ evaluate: () => true });

	const uploading = upload({
		tabId: 105,
		paths: ["/tmp/a.txt"],
		timeoutMs: 20,
	});
	const rejection = expect(uploading).rejects.toThrow(
		"timeout: no file chooser opened",
	);
	setTimeout(() => {
		stub.emit({ tabId: 999 }, "Page.fileChooserOpened", { backendNodeId: 7 });
	}, 0);

	// 先推进 0ms：跑完 upload 从入队到挂超时定时器之间的微任务。
	await vi.advanceTimersByTimeAsync(0);
	await vi.advanceTimersByTimeAsync(20);
	await rejection;
});

it("定时器先到、激活点击后抛错时不留下未处理的 rejection", async () => {
	vi.useFakeTimers();
	const stub = stubChrome({
		evaluate: () =>
			new Promise((_resolve, reject) => {
				setTimeout(
					() => reject(new Error("page_error: evaluation failed")),
					30,
				);
			}),
	});

	const uploading = upload({
		tabId: 106,
		paths: ["/tmp/a.txt"],
		timeoutMs: 10,
	});
	const rejection = expect(uploading).rejects.toThrow(
		"page_error: evaluation failed",
	);

	// 先推进 0ms：跑完 upload 从入队到挂超时定时器之间的微任务。
	await vi.advanceTimersByTimeAsync(0);
	await vi.advanceTimersByTimeAsync(10);
	await vi.advanceTimersByTimeAsync(20);
	await rejection;

	expect(stub.calls.at(-1)?.params).toEqual({ enabled: false });
	expect(stub.debugger.onEvent.removeListener).toHaveBeenCalled();
});

it("关拦截失败不覆盖原始错误", async () => {
	const stub = stubChrome({
		evaluate: pageEvaluate(),
		send: (method, params) => {
			if (
				method === "Page.setInterceptFileChooserDialog" &&
				params.enabled === false
			)
				throw new Error("Detached");
			return {};
		},
	});

	await expect(
		upload({ tabId: 107, paths: ["/tmp/a.txt"], timeoutMs: 1000 }),
	).rejects.toThrow("page_error: page has no input[type=file]");

	expect(
		stub.calls.some(
			(call) =>
				call.method === "Page.setInterceptFileChooserDialog" &&
				call.params.enabled === false,
		),
	).toBe(true);
});

it("调试器已经摘掉时不再发关闭拦截的命令", async () => {
	const stub = stubChrome({
		send: async (method) => {
			if (method === "Runtime.evaluate") {
				// 命令到期被放弃：调试器先摘掉，页面调用随后失败。
				await releaseAll();
				return { result: { value: false } };
			}
			return {};
		},
	});

	await expect(
		upload({ tabId: 108, paths: ["/tmp/a.txt"], timeoutMs: 1000 }),
	).rejects.toThrow("page_error: page has no input[type=file]");

	expect(
		stub.calls.filter(
			(call) =>
				call.method === "Page.setInterceptFileChooserDialog" &&
				call.params.enabled === false,
		),
	).toHaveLength(0);
});
