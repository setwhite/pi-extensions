# pages

- `planPages` 只吃普通值，算出页边界与路径，不写盘。
- 页文件写出后不再改写；同路径二次写入直接跳过。
- 页号来自 `<session8>/.next-page`，只进不退；清理页不删计数器。
- 超预算的目录组搬进 `index-<序号>.md`，序号至少补到 3 位，过 999 自然变长；解析只认 3 位以上。编号只进不退。
- `cleanExpiredPages` 按保留天数删页，不碰计数器与 index 文件。
- 页号与 index 序号的解析只在本模块：`prewarm/` 读搬运文件时复用同一套，不另写正则。
- 页路径格式 `p<page>-t<seq>-<turn>-<fp>.md` 是模型与程序之间的契约，改它要同步目录解析与预热。
- `estimateTokens` 是估算，只用于预算，不追求与宿主 tokenizer 一致。
