# ssrf/ — 静态 SSRF 守卫

发请求前的字面量 URL 判定：协议、主机名、字面量 IP。**不解析 DNS、不发任何请求、不 import 宿主包**。

判定清单与错误类型在 `src/ssrf/index.ts`，逐条断言在 `test/ssrf.test.ts`。本文不复述。

## IPv6 的两类特殊前缀

- `ff00::/8`（组播）不是可抓取的单个主机，按不可访问处理。
- `::ffff:0:0:0/96`（IPv4-translated，RFC 2765 已废弃）的内层就是一个 IPv4 地址，判定交给 IPv4 那把尺子，与 IPv4-mapped 一致。只看外层前缀一律拒绝会误伤内层为公网地址的写法。

坑：压缩写法有歧义。`::ffff:0:0:0:1`（5 个显式 hextet）解析成 `0000:0000:0000:ffff::1`，不在 translated 前缀里；内层为 `0.0.0.1` 的 translated 写法归一化后是 `::ffff:0:0:1`。按 URL 规范解析的结果判定，不按字面猜。

## 明确不做

DNS 解析、DNS rebinding 检测（[DEC-0007](../decisions/0007-truncate-and-spill.md)）。主机名解析到私网的场景，本模块放行。这条是安全边界，不是遗漏。
