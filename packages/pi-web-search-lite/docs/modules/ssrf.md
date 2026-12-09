# ssrf

- 只判字面量 URL：协议、主机名、字面量 IP。不解析 DNS、不发请求。
- `ff00::/8` 是组播，按不可访问处理。
- `::ffff:0:0:0/96` 是 IPv4-translated，内层按 IPv4 规则判；只看外层前缀会误伤内层为公网地址的写法。
- 压缩写法有歧义，按 URL 规范解析后的结果判，不按字面猜。
- 不做 DNS rebinding 检测。主机名解析到私网时本模块放行，这是安全边界，不是遗漏（[DEC-0007](../decisions/0007-truncate-and-spill.md)）。
