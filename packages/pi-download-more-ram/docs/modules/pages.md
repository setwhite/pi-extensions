# pages

- `planPages` 只吃普通值，算出页边界与路径，不写盘。
- 页文件写出后不再改写；同路径二次写入直接跳过。
- 页号来自 `<session8>/.next-page`，只进不退；清理页不删计数器。
- 超预算的目录组搬进 `index-NNN.md`，编号也只进不退。
- `cleanExpiredPages` 按保留天数删页，不碰计数器与 index 文件。
- 页路径格式 `p<page>-t<seq>-<turn>-<fp>.md` 是模型与程序之间的契约，改它要同步目录解析与预热。
- `estimateTokens` 是估算，只用于预算，不追求与宿主 tokenizer 一致。
