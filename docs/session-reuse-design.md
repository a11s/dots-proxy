# Dots Proxy 会话重用优化设计

版本: 1.0

状态: 提案

作者: Roo

更新时间: 2025-09-04


目录

- 背景与问题
- 目标与指标
- 总体架构
- 会话池机制设计
- 会话状态管理与恢复
- 客户端会话管理
- 实现步骤与代码建议
- 测试方案
- 风险与回滚
- 配置与运维
- FAQ

---

背景与问题

项目当前存在的问题：
1. 每次创建新会话都会调用 Gradio 的 new_chat，额外往返和状态切换开销。
2. 现有 SessionManager 已缓存会话，但把 conversationId 与单个 Gradio 会话强绑定，导致对话数与 upstream 会话数 1:1 增长。
3. 客户端需手动管理 conversation_id，服务端响应中未返回会话 ID，难以复用。

现有代码关键位置（点击可跳转）：
- 服务器路由与请求调度: [JavaScript.DotsProxyServer()](src/server.js:7), [JavaScript.handleChatCompletions()](src/server.js:185), [JavaScript.handleRegularResponse()](src/server.js:223), [JavaScript.handleStreamingResponse()](src/server.js:246)
- 会话管理: [JavaScript.SessionManager()](src/session-manager.js:3), [JavaScript.getSession()](src/session-manager.js:29), [JavaScript.sendMessage()](src/session-manager.js:66), [JavaScript.deleteSession()](src/session-manager.js:80)
- Gradio 客户端: [JavaScript.GradioClient()](src/gradio-client.js:3), [JavaScript.initialize()](src/gradio-client.js:26), [JavaScript.sendMessage()](src/gradio-client.js:46), [JavaScript.sendMessageWithStream()](src/gradio-client.js:92), [JavaScript.newChat()](src/gradio-client.js:169)
- 消息转换与对话ID提取: [JavaScript.MessageTransformer()](src/message-transformer.js:3), [JavaScript.transformToGradio()](src/message-transformer.js:8), [JavaScript.transformToOpenAI()](src/message-transformer.js:47), [JavaScript.extractConversationId()](src/message-transformer.js:203)

---

目标与指标

- 减少 new_chat 调用次数 ≥ 90%（与当前每新对话调用一次相比）。
- P50 响应时延降低 ≥ 15%，P95 降低 ≥ 10%。
- 并发能力提升：在相同 upstream 并发限制下，吞吐提升 ≥ 20%。
- 稳定性：连接断开自动恢复成功率 ≥ 99%。
- 可观测性：记录池尺寸、命中率、溢出与错误率。

---

总体架构

设计思想：引入“Gradio 会话池”，将 upstream 连接生命周期与下游 conversationId 解耦；对话绑定按需发生，空闲时回收复用；提供“软重置（edit/regenerate）+ 硬重置（new_chat）”的混合策略。

架构图

```mermaid
flowchart LR
    Client -- HTTP(S) --> DotsProxy[[DotsProxyServer]]
    DotsProxy -- route --> SessionMgr[SessionManager]
    SessionMgr -- acquire/release --> Pool[Gradio Session Pool]
    subgraph Pool
      direction TB
      S1[GradioClient#1]:::s
      S2[GradioClient#2]:::s
      S3[GradioClient#N]:::s
    end
    Pool -- submit/edit/regenerate/new_chat --> Gradio[Gradio App]

    classDef s fill:#eef,stroke:#99f;
```

关键流转

1) 获取响应：SessionManager 尝试基于 conversationId 命中已绑定 session；未命中则从空闲池获取或新建。
2) 会话复用：绑定生命周期内多次请求直连同一 upstream 会话，无需重复 new_chat。
3) 软/硬重置：遇到“重试/改写/清空”需求时，优先使用 regenerate/edit_message/confirm_edit_message；必要时才调用 new_chat。

---

会话池机制设计

数据结构

- Pool.sockets: Map&lt;sessionId, SessionHandle&gt;
- Pool.free: Set&lt;sessionId&gt;
- Pool.busy: Set&lt;sessionId&gt;
- Bindings: Map&lt;conversationId, sessionId&gt;
- SessionHandle:
  - id: string
  - client: GradioClient 实例（见 [JavaScript.GradioClient()](src/gradio-client.js:3)）
  - state: idle | busy | closing | error
  - createdAt, lastActivity
  - inflight: number（并发安全保护，一般限制为 1）
  - failCount: number（用于熔断）
  - historyLen: number（最近一次 data[5].items.length）

生命周期与算法

- 预热（Server 启动）：
  - 启动 N=minPoolSize 个 GradioClient 连接（[JavaScript.initialize()](src/gradio-client.js:26)）。
  - 是否立即 new_chat 由策略 newChatStrategy 决定（默认 on_assign）。

- 获取（acquire）：
  - 若 Bindings 命中 conversationId，则返回该 session（状态置 busy）。
  - 否则从 Pool.free 取一条；若空且池总数 &lt; maxSize，则创建新连接；否则等待 acquireTimeout 或走降级（直连新建）。
  - 首次绑定时按策略执行 reset：
    - on_assign: 调用 [JavaScript.newChat()](src/gradio-client.js:169) 清空历史。
    - lazy_if_dirty: 若 historyLen&gt;0 或 state 非 clean，再 new_chat。
    - never: 永不 new_chat（仅适合上游每次 submit 自带清空逻辑）。

- 释放（release）：
  - 请求完成后仅将 inflight--；若会话未解除绑定（仍在活跃会话窗口内），保持 busy 便于下一条消息低延时命中。
  - 当对话超过 idleTTL 未活跃时，解除绑定并放回 Pool.free。

- 清理（sweeper）：
  - 定时扫描，关闭长时间空闲（&gt; maxIdle）的连接或失败过多的连接（failCount 超阈值）。

并发与公平性

- 单会话串行：同一 session inflight 限制为 1，第二个请求返回 409 或排队（推荐：短时队列 + 超时）。
- 会话抢占：当无空闲且接入新对话，可抢占最老 idle 绑定（若其 idle 时间 &gt; idlePreemptMs）。
- 负载均衡：简单的 LRU 选择空闲会话即可；可扩展为加权最少连接。

度量与日志

- 池尺寸、空闲/忙状态、命中率、平均获取耗时、new_chat 调用次数、edit/regenerate 次数、失败率、熔断打开时长。

---

会话状态管理与恢复

状态追踪

- lastActivity（毫秒）
- inflight（0/1）
- historyLen：从 submit 响应 data[5].items 解析（见 [JavaScript.sendMessage()](src/gradio-client.js:46)）
- failCount / circuitOpenUntil

重置策略

- 硬重置（Hard Reset）：调用 [JavaScript.newChat()](src/gradio-client.js:169)。用于彻底清空历史、对话切换或脏状态修复。
- 软重试（Retry）：调用 regenerate_message 重新生成上一个 assistant 回复，用于“重试”语义。
- 软改写（Edit）：先 edit_message 修改最后一条 user，再 confirm_edit_message 重跑；用于“改写并重试”。

异常与恢复

- 向下兼容与自动恢复：
  - 连接异常：当 [JavaScript.sendMessage()](src/gradio-client.js:46) 捕获到 “disconnected/connection” 错误时，自动重连一次（代码已有），若仍失败，销毁该 session 并重建。
  - 端点 5xx：指数退避（100ms, 300ms, 700ms）重试最多 retryAttempts 次（配置项）。
  - 熔断：连续失败 &gt; N 次则标记 session 熔断 circuitOpenUntil=now+cooldownMs，不参与分配。
  - 自愈：sweeper 定期尝试对熔断的连接做轻量 healthCheck（见 [JavaScript.healthCheck()](src/gradio-client.js:188)）。

---

客户端会话管理

输入端

- 支持 3 种传入 conversation_id 的方式（按优先级）：
  1) HTTP Header: X-Conversation-Id
  2) JSON Body: conversation_id 字段
  3) OpenAI messages[*].metadata.conversation_id（现有，见 [JavaScript.extractConversationId()](src/message-transformer.js:203)）

输出端

- 在 OpenAI 兼容响应顶层增加字段 conversation_id，便于前端保存与复用。
- SSE 流式：第一帧发送 meta: {"conversation_id":"..."}，后续按增量内容发送。

辅助接口（可选）

- GET /v1/sessions/claim -&gt; 分配一个 conversation_id（不发送消息）
- POST /v1/sessions/release -&gt; 主动释放
- GET /v1/sessions/:id -&gt; 查询状态/心跳

---

实现步骤与代码建议

变更范围与优先级

- P0（功能最小闭环）
  - 引入会话池（在 [JavaScript.SessionManager()](src/session-manager.js:3) 内部实现，不新建文件亦可）
  - 支持 Header/Body 读取 conversation_id，响应体返回 conversation_id
  - 单会话串行与基本失败重试

- P1
  - 支持 regenerate_message / edit_message / confirm_edit_message
  - SSE 首帧 meta
  - 池化指标日志

- P2
  - 预热与抢占
  - 熔断器与健康探测
  - 可选新文件 GradioSessionPool 分离

关键代码改动建议

1) server 接入/返回 conversation_id

- 在 [JavaScript.handleChatCompletions()](src/server.js:185) 中，除现有的 [JavaScript.extractConversationId()](src/message-transformer.js:203) 之外，再尝试从 req.headers['x-conversation-id'] 与 req.body.conversation_id 获取。
- 在 [JavaScript.handleRegularResponse()](src/server.js:223) 转换后，向 openaiResponse 顶层填充 conversation_id。
- 流式 [JavaScript.handleStreamingResponse()](src/server.js:246) 在首帧写入 meta。

示例（伪代码，非提交补丁）：

```js
// server.js 片段
// 参考: [JavaScript.handleChatCompletions()](src/server.js:185)
const headerConvId = req.headers['x-conversation-id'];
const bodyConvId = req.body.conversation_id;
let conversationId = headerConvId || bodyConvId || this.transformer.extractConversationId(req.body.messages);

// 参考: [JavaScript.handleRegularResponse()](src/server.js:223)
const openaiResponse = this.transformer.transformToOpenAI(gradioResponse, req.body);
openaiResponse.conversation_id = conversationId;
res.json(openaiResponse);

// 参考: [JavaScript.handleStreamingResponse()](src/server.js:246)
res.write(`data: ${JSON.stringify({event:'meta', conversation_id: conversationId})}\n\n`);
```

2) SessionManager 引入池化

- 扩展 [JavaScript.SessionManager()](src/session-manager.js:3) 内部结构：free/busy/Bindings。
- 新增 acquireSession(conversationId) / releaseIfIdle(conversationId) / unbind(conversationId)
- 修改 [JavaScript.sendMessage()](src/session-manager.js:66)：按 conversationId 获取绑定，未命中则从池获取，必要时执行 reset。
- 清理器复用 [JavaScript.startCleanup()](src/session-manager.js:92) 定时扫描，引入更细粒度的清理逻辑。

伪代码：

```js
// session-manager.js 片段
// 参考: [JavaScript.sendMessage()](src/session-manager.js:66)
async sendMessage(conversationId, message, opts={}) {
  const sess = await this.acquireSession(conversationId);
  try {
    const resp = await sess.client.sendMessage(message);
    sess.lastActivity = Date.now();
    // 解析 historyLen = parseChatLen(resp)
    return resp;
  } catch (e) {
    sess.failCount++;
    this.maybeRecycle(sess);
    throw e;
  }
}
```

3) GradioClient 扩展 edit/regenerate

- 在 [JavaScript.GradioClient()](src/gradio-client.js:3) 增加：
  - async editMessage(index, newContent) -&gt; 调用 "/edit_message"
  - async confirmEditMessage() -&gt; "/confirm_edit_message"
  - async regenerateMessage(index) -&gt; "/regenerate_message"

伪代码（端点名按 Gradio App 暴露为准）：

```js
// gradio-client.js 片段
// 参考: [JavaScript.loadGradioClient()](src/gradio-client.js:16) / [JavaScript.initialize()](src/gradio-client.js:26)
async editMessage(index, newContent){
  if(!this.client) await this.initialize();
  return await this.client.predict("/edit_message", { index, content: newContent });
}
async confirmEditMessage(){
  if(!this.client) await this.initialize();
  return await this.client.predict("/confirm_edit_message", {});
}
async regenerateMessage(index){
  if(!this.client) await this.initialize();
  return await this.client.predict("/regenerate_message", { index });
}
```

4) MessageTransformer 返回 conversation_id

- 在 [JavaScript.transformToOpenAI()](src/message-transformer.js:47) 中，允许接收第三参 conversationId 或从 requestData 读取，并复制到返回对象顶层字段。

伪代码：

```js
// message-transformer.js 片段
// 参考: [JavaScript.transformToOpenAI()](src/message-transformer.js:47)
transformToOpenAI(gradioResponse, requestData = {}, conversationId){
  const resp = { ...existing };
  resp.conversation_id = conversationId || requestData.conversation_id || null;
  return resp;
}
```

配置项建议

- session.pool.minSize: 0（预热最小连接数）
- session.pool.maxSize: 8
- session.pool.acquireTimeoutMs: 300
- session.pool.idleTTL: 120000（对话绑定空闲超时）
- session.pool.maxIdleMs: 600000（连接最大空闲）
- session.pool.newChatStrategy: "on_assign" | "lazy_if_dirty" | "never"
- gradio.retryAttempts: 3（已存在）

---

测试方案

验证会话重用

- 用同一 conversation_id 连续发送 3 次，断言只有首次发生绑定且无 new_chat（或仅首次 new_chat）。
- 用不同 conversation_id 共 10 次，请求间隔短于 idleTTL，观察池大小 ≤ maxSize，new_chat 总次数显著低于基线。

性能测试

- 场景 A：并发 10，QPS 5，消息短文本，测 P50/P95 与 CPU/内存；对比改造前。
- 场景 B：并发 50，池大小 8，观察 acquire 等待与错误率。

失败与恢复

- 模拟 upstream 断开：让 [JavaScript.sendMessage()](src/gradio-client.js:46) 抛 connection 错，验证自动重连与重试。
- 模拟 5xx：断言指数退避与熔断生效，熔断期不再分配该 session。

流式响应

- 校验首帧 meta 中的 conversation_id，后续分片仅包含增量内容；结束帧 [DONE] 保持不变（见 [JavaScript.handleStreamingResponse()](src/server.js:246)）。

覆盖用例清单

- 基本：单轮/多轮、短文本/长文本
- 并发：同对话并发（应被串行化）、不同对话并发（应分摊到不同 session）
- 重置：retry（regenerate）、edit+confirm、hard reset（new_chat）
- 资源：池满、预热、回收
- 稳定：断连、自愈、熔断

---

风险与回滚

- new_chat 语义差异：不同 Gradio App 可能自定义端点，需以配置驱动；发现异常可切回“always new_chat”。
- edit/regenerate 兼容性：若上游未暴露，对应功能自动降级为 new_chat + submit。
- 串行化带来的等待：通过合理池大小、预热、抢占缓解。
- 回滚方案：配置开关 disablePool=true，恢复为旧版 [JavaScript.getSession()](src/session-manager.js:29) 1:1 绑定策略。

---

配置与运维

- 新增配置写入 config.json，并在 [JavaScript.getDefaultConfig()](src/server.js:52) 与 [JavaScript.getDefaultConfig()](src/session-manager.js:15) 体现默认值。
- 观察指标日志：在 /health 增补池统计（总数/空闲/忙、命中率），通过 [JavaScript.getStats()](src/session-manager.js:117) 扩展返回。
- 预热：Server 启动后打印预热完成日志（数量、失败重试次数）。

---

FAQ

问：为什么不完全依赖 new_chat 清空历史？
答：new_chat 虽成本不高，但仍有 RPC 往返与状态切换代价；结合软重置可进一步减少不必要调用，并支持“重试/改写”业务语义。

问：会话会不会串话？
答：通过 conversationId 绑定与单会话串行化，直到 idleTTL 解除绑定；解除前不会被其他对话复用，避免串话。

问：如何拿到 conversation_id？
答：服务端在所有响应（含流式首帧）返回 conversation_id；客户端首个请求可不传，服务端生成并回传，后续携带即可复用。

结束语

本设计以“最小改动、渐进增强”为原则，优先交付 P0 以获得可观的 new_chat 降幅与时延收益，再逐步引入软重置、预热与熔断等增强能力。
## 序列图

为清晰展示会话复用与重置流程，补充以下序列图与状态机。

- 相关实现参考：
  - [DotsProxyServer()](src/server.js:7)
  - [handleChatCompletions()](src/server.js:185)
  - [handleRegularResponse()](src/server.js:223)
  - [handleStreamingResponse()](src/server.js:246)
  - [SessionManager()](src/session-manager.js:3)
  - [SessionManager.sendMessage()](src/session-manager.js:66)
  - [GradioClient.sendMessage()](src/gradio-client.js:46)
  - [GradioClient.sendMessageWithStream()](src/gradio-client.js:92)
  - [GradioClient.newChat()](src/gradio-client.js:169)
  - [MessageTransformer.validateOpenAIRequest()](src/message-transformer.js:112)
  - [MessageTransformer.extractConversationId()](src/message-transformer.js:203)
  - [MessageTransformer.transformToOpenAI()](src/message-transformer.js:48)

### 1) 普通响应（会话复用）

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant S as DotsProxyServer
  participant SM as SessionManager
  participant P as Session Pool
  participant G as Gradio App

  C->>S: POST /v1/chat/completions (messages, optional conversation_id)
  S->>S: 校验格式 / 提取 conversation_id
  S->>SM: acquire/sendMessage(conversation_id, msg)
  alt 命中绑定
    SM->>G: /submit
  else 未命中
    SM->>P: 取空闲或新建
    SM->>G: (按策略) /new_chat?
    SM->>G: /submit
  end
  G-->>SM: data[5].items... (包含最新 assistant)
  SM-->>S: gradioResponse
  S-->>C: JSON response + conversation_id
```

要点：
- 首次绑定按 newChatStrategy 执行（on_assign / lazy_if_dirty / never）。
- 单会话串行（inflight<=1），防止同会话内并发串话。

### 2) 流式响应（SSE）

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant S as DotsProxyServer (SSE)
  participant SM as SessionManager
  participant G as Gradio App

  C->>S: POST /v1/chat/completions (stream=true)
  S-->>C: data: {"event":"meta","conversation_id":"..."}
  S->>SM: sendMessageWithStream(conversation_id, msg)
  loop 增量分片
    SM->>G: /submit (stream)
    G-->>SM: msg(type=data|status)
    SM-->>S: 最新 partial content
    S-->>C: data: chat.completion.chunk
  end
  S-->>C: data: [DONE]
```

要点：
- 首帧返回 meta，包含 conversation_id，便于前端保存复用。
- 仅发送新增增量，减少重复数据。

### 3) 软重置/重试（regenerate/edit/confirm）

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant S as DotsProxyServer
  participant SM as SessionManager
  participant G as Gradio App

  Note over C,S: 用户请求“重试/改写”
  alt 重试
    SM->>G: /regenerate_message { index }
  else 改写
    SM->>G: /edit_message { index, content }
    SM->>G: /confirm_edit_message {}
  end
  G-->>SM: 新结果
  SM-->>S: gradioResponse
  S-->>C: JSON + conversation_id
```

要点：
- 优先软重置以避免不必要的 /new_chat 调用。
- 若会话状态脏或语义需要全清，再执行硬重置 /new_chat。

### 4) 会话句柄状态机（可选）

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> busy: acquire
  busy --> idle: release
  idle --> closing: maxIdle/cleanup
  busy --> error: exception
  error --> closing: recycle
  closing --> [*]
```

说明：
- idle：空闲可复用；busy：处理中；error：连续失败或断连；closing：回收关闭中。
- sweeper 定期扫描 idle 超时与 error 熔断，维持池健康。