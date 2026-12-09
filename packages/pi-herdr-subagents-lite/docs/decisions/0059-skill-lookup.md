# 0059 skills 白名单按名字查 pi 的发现集

`skills: [a, b]` 不再只认 `<agent-dir>/skills/<name>`，名字交给 pi 自己的发现器解析：`DefaultPackageManager.resolve()` 出路径，`loadSkills()` 出 `name → filePath`。白名单的寻址范围等于 pi 默认发现集；名字查不到报 `profile_invalid`。

不复制 pi 的发现规则，也不缓存：`run` 由人触发，一次目录扫描是毫秒级。

代价：每次 `run` 与 `send` 重启多一次磁盘扫描；改 skill 后要重启 pi；`SettingsManager.create` 的 `projectTrusted` 默认 true，必须显式传扩展的 `trusted`，否则未受信项目也能解析项目 skill。
