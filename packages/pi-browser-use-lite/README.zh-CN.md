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

一个全局文件：`<agent-dir>/pi-browser-use-lite/config.json`。`<agent-dir>` 默认是 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。没有项目级配置。文件缺失时全用默认值。修改后执行 `/reload` 或重启 pi。

未知键或类型错误会在启动时报错，并一次列出所有问题字段。数值越界按字段范围截断，不报错；`screenshot.format` 填了未知值回退为 `png`。至少要保留一组工具启用。截图默认落在 `<agent-dir>/pi-browser-use-lite/screenshots`，可用 `screenshot.dir` 改。下面的 `//` 注释只是解释，真实文件必须是严格 JSON。

```jsonc
{
  // 配套浏览器扩展轮询的本地桥端口，截断到 1–65535。
  "bridge": { "port": 17318 },
  "policy": {
    "authorizeOnStart": false,                  // true = 每次会话启动即授权
    "closeOwnTabsOnExit": true                  // 会话退出时关闭 Pi 打开的标签页
  },
  "input": {
    "dragSteps": 10,                            // 拖拽插值步数，截断到 1–100
    "scrollSteps": 5                            // 每次滚动的步数，截断到 1–100
  },
  "timing": {
    "navigateTimeoutMs": 15000                  // 导航超时毫秒数，截断到 1000–120000
  },
  "output": {
    "maxElements": 80,                          // 每次 read 列出的控件数，截断到 1–1000
    "refsChars": 8000,                          // read 输出字符预算，截断到 500–32000
    "textChars": 4000,                          // 正文输出字符预算，截断到 1000–200000
    "evalChars": 4000                           // eval 输出字符预算，截断到 200–32000
  },
  "screenshot": {
    "format": "png",                            // png / jpeg
    "keepNewest": 20                            // 目录里保留的文件数，截断到 1–1000
  },
  // 能力组，各开关默认都为 true：
  //   chrome_tab: open tabs use close
  //   chrome_act: go click hover drag type key scroll upload wait eval
  //   chrome_see: read text changes inspect console network request
  //   chrome_vision: shot
  //   chrome_cdp: cdp
  "tools": {
    "chrome_tab": { "enabled": true },
    "chrome_act": { "enabled": true },
    "chrome_see": { "enabled": true },
    "chrome_vision": { "enabled": true },
    "chrome_cdp": { "enabled": true }           // 设为 false 禁用原始 CDP
  }
}
```

从 0.13 起，`tools.*.enabled` 按示例里的分组控制步骤。`tools.<id>.name` 和 `guidance` 仍会校验，但只有兼容入口使用。旧版 `chrome_*` 调用、工具改名和 `guidance` 仅在兼容入口 `src/extension/legacy.ts` 生效。需要时用它替代默认入口，不要同时加载。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与测试 seam |
| [GLOSSARY](docs/GLOSSARY.md) | 一个概念一个名字 |
| [步骤速查](docs/specs/0001-tool-surface.md) | 步骤、参数与限制 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.md#development)维护。

### 手动测试

在源码仓库的本包目录运行。先在 Vivaldi 重新加载已解压的配套扩展。只保留一个浏览器轮询。测试期间不要操作临时测试窗口。

- `pnpm test:smoke` 跑 7 项固定步骤，不调用模型。
- `pnpm test:e2e` **消耗真实模型额度**。保持一个 Pi 会话运行，用 `/chrome status` 确认桥已连接且空闲。模型与凭据沿用[真实模型测试](../../README.zh-CN.md#真实模型测试)的配置。每项新建独立的 Pi SDK 会话，执行 `/chrome on`，让模型根据本地网址和任务目标自主操作。测试同时核对最终答案和服务端事件。不接管个人窗口。模型供应商会收到本地测试任务与工具返回。
- 用 `pnpm test:e2e search newtab` 选择任务。默认依次跑 search、duplicate、form、extract、debug、newtab。每项模型和工具执行限时 90 秒，最多 9 次模型响应、8 次工具调用。逐轮报告在仓库根目录的 `.tmp/browser-e2e-*/`。两组实测都不进 CI 或 `pnpm check`。

## 致谢

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome)：本地桥、扩展、授权流程与 CDP 输入层底本。
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro)：五工具形态与工具面体量约束。

## 许可证

MIT，见 [LICENSE](LICENSE)。
