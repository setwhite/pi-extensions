# pi-browser-use-lite

[English](README.md) | 简体中文

用一个 `browser` 工具驱动本机 Chromium 浏览器。打开页面、操作和读取结果可以一次完成。

需要 Node `>= 22.19` 和 Chromium 浏览器。

## 安装与授权

1. 运行 `pi install npm:pi-browser-use-lite`，重启 Pi。
2. 执行 `/chrome status`。在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，加载命令打印的目录。升级后重新加载同版本的浏览器扩展。
3. 确认状态为 `connected: yes`，再用 `/chrome on` 授权当前会话。用 `/chrome off` 撤销。开关只更新状态栏，不弹提示。`chrome on` 和 `chrome off` 表示授权状态，连接详情用 `/chrome status` 查看。

默认新建独立窗口，不请求焦点。`use` 只激活标签，不把窗口带到前台。如果你正在看这个窗口，仍能看到标签切换。

如需操作已有页面，用 `/chrome attach` 选择并确认窗口。授权范围是**该窗口当前和之后打开的所有 HTTP(S) 标签页**，不只当前页。请先移走不希望 Pi 访问的页面。

## 一次调用完成多步

从 0.14 起，工具名仍是 `browser`。每步改用数组 `[动作, ...参数]`，不再接受对象步骤。请同步修改已有提示词和脚本。

```js
browser({ steps: [
  ["open", "https://example.org"],
  ["text", "Example Domain"]
] })
```

- `open` 新建标签页，`go` 在当前目标页导航。启用读取能力后，末步导航会预览控件和一小段正文。
- `["read"]` 看控件，`["read","价格"]` 查控件和匹配行，`["text",["价格","库存"]]` 查包含任一关键词的正文行。读全文用 `["text"]`，不用传 `{}`。
- `["type","搜索","pi","Enter",true]` 替换输入框内容并提交。异步结果可先用 `["wait","搜索结果",5000]` 等待，再读取。它只检查当前目标标签，最多等 5 秒。正文直接写，不加 `text:`。
- 预期打开新标签时，用 `[["click","查看报告"],["tabs"]]`。点击或回车后紧跟 `tabs`，会短暂等待新标签出现。只有能确认唯一子页时才跟随。读之前看 `*` 标记的目标，`[active]` 只表示窗口里的活动标签。没看到新页时重新查 `tabs`，不要重复点击。
- 排查提交结果时，用 `[["click","同步"],["network","api",true],["console"]]`。网络列表短暂等待本次动作后 URL 含 `api` 的请求。看到 `pending` 时只重读日志，不要再次提交。默认隐藏扩展资源。
- 点击时可用精确名称、`@ref` 或 `css:选择器`。名称有歧义时返回候选。预检失败时整批都未执行。运行中失败会停止后续步骤，不回滚已完成的操作。重试前先核对进度。

## 配置

可选文件：`<agent-dir>/pi-browser-use-lite/config.json`。修改后执行 `/reload`。示例列出默认的授权与能力开关；把 `chrome_cdp.enabled` 设为 `false` 可禁用原始 CDP 调用。

```jsonc
{
  "policy": { "authorizeOnStart": false, "closeOwnTabsOnExit": true },
  "tools": { "chrome_cdp": { "enabled": true } }
}
```

从 0.13 起，`tools.*.enabled` 控制各组步骤，对应关系见[配置模块](docs/modules/config.md)。旧版 `chrome_*` 调用、工具改名和 `guidance` 仅在兼容入口 `src/extension/legacy.ts` 生效。需要时用它替代默认入口，不要同时加载。

[步骤速查](docs/specs/0001-tool-surface.md) · [架构](docs/ARCHITECTURE.md)

## 手动测试

在源码仓库的本包目录运行。先在 Vivaldi 重新加载已解压的配套扩展。只保留一个浏览器轮询。测试期间不要操作临时测试窗口。

- `pnpm test:smoke` 跑 7 项固定步骤，不调用模型。
- `pnpm test:e2e` **消耗真实模型额度**。保持一个 Pi 会话运行，用 `/chrome status` 确认桥已连接且空闲。先在 Pi 配好 `opencode-go/deepseek-v4.1-flash`。每项新建独立的 Pi SDK 会话，执行 `/chrome on`，让模型根据本地网址和任务目标自主操作。测试同时核对最终答案和服务端事件。不接管个人窗口。模型供应商会收到本地测试任务与工具返回。
- 用 `pnpm test:e2e search newtab` 选择任务。默认依次跑 search、duplicate、form、extract、debug、newtab。每项模型和工具执行限时 90 秒，最多 9 次模型响应、8 次工具调用。逐轮报告在仓库根目录的 `.tmp/browser-e2e-*/`。两组实测都不进 CI 或 `pnpm check`。

## 致谢

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome)：本地桥、扩展、授权流程与 CDP 输入层底本。
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro)：五工具形态与工具面体量约束。

## 许可证

MIT，见 [LICENSE](LICENSE)。
