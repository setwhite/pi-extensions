# providers

- `parallel` 固定 `mode: "fast"`，约 700ms；默认档 `advanced` 约 3s。
- `parallel` 只发 `search_queries: [query]`，不发 `objective`。`query` 是检索式，`objective` 要自然语言目标，塞一起会污染结果。
- `deepseek` 优先 `summary`（给模型读）于 `snippet`（UI 用）；`keenable` 反过来，`snippet` 优先于 `description`。
- 换源、缺 key 与默认值见 [DEC-0001](../decisions/0001-explicit-search-provider.md)。
