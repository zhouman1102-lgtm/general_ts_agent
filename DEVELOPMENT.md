# 开发记录

## 项目概述

从零构建一个 TypeScript ReAct Agent 框架，基于 LangChain，目标是生产可用。

## 技术栈

- **LangChain** (`langchain`, `@langchain/openai`) — LLM 抽象层
- **Zod** — 工具输入的运行时 schema 校验
- **tiktoken** — 精确 token 计数
- **Vitest** — 测试框架
- **tsx** — 直接运行 TypeScript

## 目录结构

```
src/
  core/
    agent.ts      # ReactAgent 核心类 (~690 行)
    builder.ts    # AgentBuilder + createTool / createSubAgentTool / createHandoffTool
    types.ts     # 所有 TypeScript 接口定义
    parser.ts    # ReAct 输出正则解析 (中/英文)
    prompt.ts    # 系统提示词构建 + Zod → JSON Schema
    tool-adapter.ts  # AgentToolDef → DynamicStructuredTool 适配
    tokenizer.ts # tiktoken 封装
  memory/
    stores.ts    # InMemoryStore / SlidingWindowStore / FileStore
    compressor.ts # 基于 LLM 的上下文摘要压缩
  tools/
    builtins.ts  # 内置工具: calculator, memory_search, scratchpad, http_fetch, current_time, __FINAL_ANSWER__
demo.ts         # 天气 + 计算器演示
subagent-demo.ts # 多 Agent 编排演示
__tests__/       # 54 个测试 (6 个测试文件)
```

## 核心功能实现

### 1. ReAct 循环

```
用户输入 → LLM (带工具) → 
  ├─ 有 tool_calls → handleToolCalls() → 并行执行 → 回结果 → 继续
  └─ 无 tool_calls → 正则解析文本 → 
       ├─ FINAL_ANSWER → 返回结果 ✅
       ├─ ACTION → fallback 文本解析执行
       └─ THOUGHT → 继续思考
```

### 2. 工具调用

通过 `llm.bindTools()` 让 LLM 生成结构化工具调用。工具 schema 用 Zod 定义，通过 `zod-to-json-schema` 转为 LangChain 兼容格式，覆盖 16 种 Zod 类型。

### 3. 并行工具执行

当 LLM 在一次响应中预测多个工具调用时，使用 `Promise.all` 并行执行，互不阻塞。

### 4. Human-in-the-loop

工具可声明 `requiresConfirmation: true`，执行前触发 `askHuman` 回调，用户可 approve / reject / modify 输入。

### 5. 重试 + 熔断器

- 重试：指数退避 (500ms × 2^attempt)
- 熔断器：连续 3 次失败后打开，后续调用直接跳过
- 注意：streaming 模式和普通模式各自独立维护计数器

### 6. Self-reflection

可选配置 `reviewerAgent`，在得到初答后让评审 Agent 打分：
- `good` → 直接返回
- `retry` → 把评审意见注入上下文，让原 Agent 修正
- `poor` → 同 retry

### 7. Handoff 机制

`createHandoffTool()` 创建一个代理工具，执行时调用目标 agent 的 `handoff()` 方法，支持传递对话历史。

### 8. Streaming

通过 `llmWithTools.stream()` 异步迭代 chunk：
- 文本 chunk 实时 emit `{ type: "chunk" }` step
- `tool_call_chunks` 累积到 Map 中（按 id/index 分组），yield 前合并为完整 tool_calls
- 通过 `config.streamChunks` 控制开关

### 9. Context Compression

当 token 超量时，将除最近 N 条外的所有消息发给 LLM 摘要，替换为一条 `[MEMORY SUMMARY]`。

### 10. Cost Tracking

通过 `usage_metadata` 字段累加 prompt / completion / total tokens。

---

## 遇到的最大问题及解决方案

### 问题 1: npm cache EACCES 权限错误

**现象**：安装依赖时报 `EACCES: permission denied` 访问 npm cache 目录。

**解决**：指定 cache 目录绕过：
```bash
npm install --cache /tmp/npm-cache-501
```

---

### 问题 2: 源码文件放错位置，import 路径不对

**现象**：所有源文件都在项目根目录，但 import 路径写成 `./core/types.js`（带 `.js` 后缀且路径不存在）。

**原因**：`tsconfig.json` 原计划用 `moduleResolution: "node"` 配 CommonJS，但实际用的是 `"bundler"` + `"module": "esnext"`，ESM 不要求 `.js` 后缀。

**解决**：
- 重构目录，把所有源文件移入 `src/core/`、`src/memory/`、`src/tools/`
- 更新所有 import 路径，去掉 `.js` 后缀
- `tsconfig.json` 保持 `moduleResolution: "bundler"` + `module: "esnext"`

---

### 问题 3: Kimi/Moonshot API 没有 `@langchain/moonshot` 包

**现象**：想用 Kimi API，但没有官方 LangChain 集成包。

**解决**：使用 `@langchain/openai` + 自定义 `baseURL: "https://api.moonshot.cn/v1"`，模型用 `moonshot-v1-8k`。

---

### 问题 4: 中文最终答案检测正则失效

**现象**：ReAct 解析器无法检测中文的 `FINAL ANSWER:` 和 `最终答案：`。

**原因**：
1. 源码中的全角冒号 `：` (U+FF1A) 在写入文件时被编码成了两个字符
2. `zod-to-json-schema` 在 CommonJS 下引入报错

**解决**：
1. 使用 ESM `import()` 动态导入 `zod-to-json-schema`
2. 在 `extractZodShape` 中用 `switch/case` 硬编码 16 种 Zod 类型，绕过了 schema 生成

---

### 问题 5: Mock 测试中 `vi.fn()` 生命周期

**现象**：`beforeEach` 中 `clearAllMocks()` 只清除返回值，不清除 `mockImplementation`。共享的 module-level `mockInvoke` 在各测试间互相干扰。

**解决**：
- 用 `let mockInvoke = vi.fn()`（无初始值）+ `mockInvoke.mockReset()` + `mockInvoke.mockResolvedValue(...)` 在每个 `beforeEach` 中独立重置
- `mockRejectedValue` 是持久化的，不需要每次重置

---

### 问题 6: Streaming 实现时死循环

**现象**：加入 streaming 后，agent 陷入死循环，API 报 400 错误。

**根因 1**：Moonshot API 拒绝空 content 的 assistant 消息。当 LLM 返回纯 tool_calls（无文本）时，`textContent = ""` 被加入消息历史，后续 LLM 调用带上这条空消息 → API 400。

**解决**：在 `buildLLMMessages()` 中跳过空 content 的 assistant 消息：
```typescript
else if (msg.content.trim()) msgs.push(new AIMessage(msg.content));
```

**根因 2**：`__FINAL_ANSWER__` 工具执行后，`return true` 只是跳出 while 循环，但 `finalResult` 仍为 null。后续 `if (!finalResult)` 分支用 stale 的 `textContent` 覆盖了正确答案。

**解决**：`handleToolCalls()` 改为返回 `string | null`（而非 `boolean`），外层据此设置 `finalResult` 后 break：
```typescript
const answer = await this.handleToolCalls(...);
if (answer !== null) {
  finalResult = this.buildResult(answer, ...);
  break;
}
```

---

### 问题 7: `try/finally` 作用域错误

**现象**：`finally` 块在 `while` 循环外部，导致 fallback return 语句永远无法执行（不可达代码）。

**解决**：引入 `finalResult` 变量，while 循环内设置它，循环结束后统一处理：
```typescript
let finalResult: AgentRunResult | null = null;
try {
  while (...) {
    if (finalAnswer) {
      finalResult = buildResult(...);
      break;
    }
  }
  if (!finalResult) {
    finalResult = buildResult(fallback, ...);
  }
} finally {
  if (memory.flush) await memory.flush();
}
return finalResult;
```

---

### 问题 8: TypeScript 编译报错 `as any` 数量多

**现状**：保留 2 处 `as any`，用于 LangChain 内部类型的灵活访问（`tool_calls`, `usage_metadata`），其余均已消除。

---

## 测试覆盖

| 文件 | 测试数 | 内容 |
|------|--------|------|
| `parser.test.ts` | 14 | 中/英文 ReAct 正则解析 |
| `stores.test.ts` | 13 | InMemory / SlidingWindow / FileStore |
| `prompt.test.ts` | 4 | 系统提示词构建 |
| `builder.test.ts` | 7 | AgentBuilder / createTool / createSubAgentTool |
| `agent.test.ts` | 15 | Agent 核心逻辑 (1 skipped) |
| `tokenizer.test.ts` | 2 | tiktoken fallback |
| **总计** | **54** | |

---

## 尚未实现 (Future Work)

- **生产可观测性**：LangSmith / LangFuse 集成
- **对话持久化**：Redis / SQLite 等持久化存储
- **Agent 级 rate limit**：防止 API 滥用
- **工具沙箱**：限制工具执行权限
- **Docker 部署**：容器化 + 健康检查
