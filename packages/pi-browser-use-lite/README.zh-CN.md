# pi-browser-use-lite

用一个 `browser` 工具驱动本机 Chromium 浏览器。打开页面、操作和读取结果可以一次完成。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装与授权](#安装与授权) · [一次调用完成多步](#一次调用完成多步) · [配置](#配置) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-browser-use-lite check`
<!-- /generated:docs -->

需要 Node `>= 22.19` 和 Chromium 浏览器。

## 安装与授权

1. 运行 `pi install npm:pi-browser-use-lite`，重启 Pi。
2. 执行 `/chrome status`。在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，加载命令打印的目录。升级后重新加载同版本的浏览器扩展。
3. 确认状态为 `connected: yes`，再用 `/chrome on` 授权当前会话。用 `/chrome off` 撤销。开关只更新状态栏，不弹提示。`chrome on` 和 `chrome off` 表示授权状态，连接详情用 `/chrome status` 查看。

默认新建独立窗口，不请求焦点。`use` 只激活标签，不把窗口带到前台。如果你正在看这个窗口，仍能看到标签切换。

如需操作已有页面，用 `/chrome attach` 选择并确认窗口。授权范围是**该窗口当前和之后打开的所有 HTTP(S) 标签页**，不只当前页。请先移走不希望 Pi 访问的页面。

## 一次调用完成多步

每步是一个数组 `[动作, ...参数]`，按顺序执行：

```js
browser({ steps: [
  ["open", "https://example.org"],
  ["text", "Example Domain"]
] })
```

| 目的 | 写法 |
|---|---|
| 看控件，或按名称、行文字查找 | `["read"]`、`["read","王佳宁"]` |
| 查正文 | `["text",["价格","库存"]]` |
| 替换输入并提交，再等结果 | `["type","搜索","pi","Enter",true]`、`["wait","搜索结果",5000]` |
| 点击后跟到新标签 | `["click","查看报告"]`、`["tabs"]` |
| 点击后查请求和报错 | `["click","同步"]`、`["network","api",true]`、`["console"]` |
| 选下拉框，原生和自绘的都行 | `["type","城市","东京"]` |
| 回答 confirm 或 prompt | `["click","删除"]`、`["dialog",true]` |
| 看页面长什么样 | `["shot"]` |

- 正文用空行分隔片段。按编号筛选时会附上同一条短记录中的上下文。页面没有明确分组时，不要把下一行当作该编号的值。
- 点击目标用精确名称、`@ref` 或 `css:选择器`。名称有歧义时返回候选。`"编辑 | SO-9"` 连同所在行一起指定控件。
- 跨域 iframe 里的内容和页面其他部分一样读取和操作。
- alert 自动确认，内容写进结果。下载完成后返回文件路径。模型能看图时，截图直接交给它。
- 参数有错时整批不执行，并给出正确写法。运行中失败会停止后续步骤，已完成的操作不回滚。
- 输入回执丢失、紧随的读取失败或检查结果被整批截断时，先单独调用 `["read"]` 等检查，再继续输入。动作已执行不代表提交成功。

全部步骤、参数和限制见[步骤速查](docs/specs/0001-tool-surface.md)。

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
  //   chrome_act: go click hover drag type key scroll upload dialog wait eval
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

`tools.*.enabled` 按示例里的分组控制步骤。旧版还接受 `tools.<id>.name` 和 `guidance`，用于五个 `chrome_*` 工具。这些工具已删除，两个字段也要从配置里删掉。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与测试 seam |
| [GLOSSARY](docs/GLOSSARY.md) | 一个概念一个名字 |
| [步骤速查](docs/specs/0001-tool-surface.md) | 步骤、参数与限制 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

### 手动测试

测试会启动一个用完即弃的无界面 Edge 或 Chromium，用自己的配置目录、桥端口和扩展副本，不碰你正在用的浏览器。找不到浏览器时，用 `PI_E2E_BROWSER` 指定可执行文件。正式版 Chrome 已不能从命令行加载扩展。

- `pnpm test:smoke` 在本机页面测试，不用模型。
- `pnpm test:e2e` 用[真实模型](../../README.zh-CN.md#真实模型测试)操作[本地仿真站点](test/e2e/site.ts)，核对回答和实际发生的操作。可指定任务，如 `pnpm test:e2e mail order`。
- `pnpm test:e2e --public` 默认串行访问[公开网站](test/e2e/public.ts)，例如用 `--public bili` 单跑 B 站。核对页面证据、独立数据源和回答。不登录、不下载、不绕过验证。页面内容会发给模型服务商。
- 模型测试消耗额度。每项模型和工具执行限时 180 秒，最多 19 次模型响应、18 次工具调用。用 `--jobs` 控制并发，`--repeat` 控制轮数。仓库根目录 `.tmp/browser-e2e-*/` 保存提示、回答、工具轨迹和用量，分享前先脱敏。

## 致谢

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome)：本地桥、扩展、授权流程与 CDP 输入层底本。
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro)：五工具形态与工具面体量约束。

## 许可证

MIT，见 [LICENSE](LICENSE)。
