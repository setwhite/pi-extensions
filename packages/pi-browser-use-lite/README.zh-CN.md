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

- 点击目标用精确名称、`@ref` 或 `css:选择器`。名称有歧义时返回候选。
- 参数有错时整批不执行，并给出正确写法。运行中失败会停止后续步骤，已完成的操作不回滚。
- 提交结果未知时，工具要求先读页面再继续，避免重复提交。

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

两组测试都连接已打开的 Vivaldi，不启动浏览器，也不进 CI。先重新加载配套扩展，保持一个 Pi 会话打开，用 `/chrome status` 确认已连接。测试期间不要操作临时窗口。

- `pnpm test:smoke`：7 项固定步骤，不调用模型。
- `pnpm test:e2e`：**消耗真实模型额度**，模型设置见[真实模型测试](../../README.zh-CN.md#真实模型测试)。同时核对答案和服务端事件。任务取自真实需求，例如找自己的专栏、看视频评论区、在邮箱里找优惠码。页面是本地仿真的重型站点，任务名见 [site.ts](test/e2e/site.ts)。用 `pnpm test:e2e mail order` 只跑指定任务。默认 4 个任务并行，用 `--jobs` 调整；比较版本时加 `--repeat 3`。每项模型和工具执行限时 180 秒，最多 19 次模型响应、18 次工具调用。报告和 `summary.json` 写入仓库根目录的 `.tmp/browser-e2e-*/`。在 Agent 里运行时放到后台再轮询：单次调用阻塞超过 5 分钟，提示词缓存可能过期。

## 致谢

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome)：本地桥、扩展、授权流程与 CDP 输入层底本。
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro)：五工具形态与工具面体量约束。

## 许可证

MIT，见 [LICENSE](LICENSE)。
