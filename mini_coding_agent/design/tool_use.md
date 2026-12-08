# Tool Use Design 
> Human
Mini Coding Agent Tool Use 设计还是参考 PI Agent，目前准备提供如下工具: 
- base、read、write、edit
Tool Use 要求实现如下:
- 工具注册逻辑需要实现，以及工具管理 ( 工具描述、工具参数、属性等等 )
- 暂时不用考虑权限、Code Mode 这些部分
- 工具返回结果需要设置阈值，比如超过多少行截断，同时确定截断位置 ( 参考 PI Agent )

Mini Coding Agent Tool Use 设计 ( edit 工具设计类似，多了匹配的部分，可以参考 PI Agent 实现 ):
![img2](../images/img2.png)

---

> gemini
> 对照你的设计与 `img2.png` 流程图，在保持改动最小、分层清晰的前提下补充以下 5 点工程建议并同步落地：
>
> 1. **清晰四层目录划分（零破坏向后兼容）**
>    - 将原单文件 `tools.py` 演进为 `tools/` 子包，并在 `tools/__init__.py` 保持原有导出：
>      - `tools/common.py`：路径解析、按规范路径加锁的 `file_mutation_lock`、Pi 风格双上限截断器（`truncate_head` / `truncate_tail`）
>      - `tools/registry.py`：`ToolRegistry`（工具注册/元数据管理/提示词指引拼接）、轻量级 Schema 参数校验、`ToolExecutor`（串/并行调度 + 后处理截断）
>      - `tools/bash.py`、`tools/read.py`、`tools/write.py`、`tools/edit.py`：四大独立工具实现（文档中 `base` 按 Pi 四件套理解为 `bash`）
>
> 2. **Write / Edit 文件锁顺序修正（避免 TOCTOU 竞态）**
>    - 流程图右侧建议将 **“加文件锁”提前到“检查文件是否存在 / 创建父目录”之前**，即用 `with file_mutation_lock(path):` 整体包裹“存在性检查 → 创建父目录 → 读/写盘”，并在 `finally` 中安全释放；锁 Key 使用 `os.path.realpath` 归一化，防止符号链接绕过锁。
>
> 3. **串行 vs 并行执行与顺序保证**
>    - 为 `Tool` 增加 `execution_mode` 属性（`"parallel"` | `"sequential"`）：`bash` 设为 `"sequential"`（命令可能有全局副作用），`read` / `write` / `edit` 设为 `"parallel"`（其中写操作通过按路径文件锁实现“不同文件并行、同一文件串行”）。
>    - 严格按 `img2.png`：一批 `tool_calls` 只要存在任意 `sequential` 工具就整批串行，否则使用 `ThreadPoolExecutor` 并发执行，但最终**严格按原始 `tool_calls` 顺序**回填 `ToolMessage`。
>
> 4. **Pi 风格双上限截断与不同工具的截断位置**
>    - 采用独立双上限（默认 `2000 行` / `50KB`，先撞到哪条按哪条截，且尽量不从行中间截断）：
>      - `read` 使用 **Head 截断**（保留开头，并在末尾提示下一次读取的 `offset` 行号）；
>      - `bash` 使用 **Tail 截断**（保留末尾报错，同时将超限完整输出落盘临时文件并提示路径，模型可用 `read` 回看）；
>      - `write` / `edit` 返回简短回执或局部 Diff，不浪费上下文。
>
> 5. **`edit` 工具四条核心 ACI 护栏**
>    - 兼容 `edits: [{old_text, new_text}]` 批量修改与单段 `old_text` / `new_text`；
>    - 保留 UTF-8 BOM 与原始换行符（LF/CRLF）；
>    - 先精确匹配，失败则做轻量模糊匹配（忽略行尾空白、智能引号与 Unicode 短横线归一化）；
>    - 死守四条防错铁律：**0 匹配报错**、**多处匹配拒绝盲改**、**多段重叠报错**、**无实质变更报错**，成功后通过 `difflib.unified_diff` 回传精简局部 Diff。
