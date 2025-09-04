const GradioClient = require('./gradio-client');
const { v4: uuidv4 } = require('uuid');

class SessionManager {
  constructor(config = null) {
    this.config = config || this.getDefaultConfig();

    const poolCfg = (this.config.session && this.config.session.pool) || {};
    this.poolConfig = {
      minSize: poolCfg.minSize ?? 0,
      maxSize: poolCfg.maxSize ?? 8,
      acquireTimeoutMs: poolCfg.acquireTimeoutMs ?? 300,
      idleTTL: poolCfg.idleTTL ?? 1800000,
      idlePreemptMs: poolCfg.idlePreemptMs ?? (poolCfg.idleTTL ?? 1800000),
      maxIdleMs: poolCfg.maxIdleMs ?? 1800000,
      newChatStrategy: poolCfg.newChatStrategy || 'on_assign'
    };

    this.sessions = new Map();
    this.bindings = new Map();

    this.sessionTimeout = this.config.session.timeout || 30 * 60 * 1000;
    this.cleanupInterval = this.config.session.cleanupInterval || 5 * 60 * 1000;

    if (this.poolConfig.minSize > 0) {
      this.prewarm(this.poolConfig.minSize).catch(err => {
        console.warn('预热失败:', err.message);
      });
    }

    this.startCleanup();
  }

  getDefaultConfig() {
    return {
      gradio: {
        baseUrl: "https://rednote-hilab-dots-demo.hf.space",
        timeout: 30000,
        retryAttempts: 3
      },
      session: {
        timeout: 1800000,
        cleanupInterval: 300000,
        pool: {
          minSize: 0,
          maxSize: 8,
          acquireTimeoutMs: 300,
          idleTTL: 1800000,
          idlePreemptMs: 1800000,
          maxIdleMs: 1800000,
          newChatStrategy: "on_assign"
        }
      }
    };
  }

  async prewarm(n) {
    const need = Math.max(0, n - this.sessions.size);
    for (let i = 0; i < need; i++) {
      try {
        await this.createSessionHandle();
      } catch (e) {
        console.warn('预热创建会话失败:', e.message);
      }
    }
    if (need > 0) console.log(`✓ 预热完成，创建 ${need} 个 upstream 会话连接`);
  }

  async createSessionHandle() {
    const id = this.generateSessionId();
    const client = new GradioClient(this.config.gradio.baseUrl, this.config.gradio);
    await client.initialize();
    const handle = {
      id,
      client,
      state: 'idle',
      createdAt: Date.now(),
      lastActivity: Date.now(),
      inflight: 0,
      failCount: 0,
      historyLen: 0,
      boundConvId: null
    };
    this.sessions.set(id, handle);
    return handle;
  }

  findFreeSession() {
    for (const handle of this.sessions.values()) {
      if (!handle.boundConvId && handle.inflight === 0 && handle.state !== 'closing') {
        return handle;
      }
    }
    return null;
  }

  // 查找可抢占的已绑定会话（长时间空闲、无并发）
  findPreemptableSession() {
    const now = Date.now();
    for (const h of this.sessions.values()) {
      if (h.boundConvId && h.inflight === 0 && (now - h.lastActivity) > this.poolConfig.idlePreemptMs) {
        return h;
      }
    }
    return null;
  }

  getBoundSession(conversationId) {
    const sid = this.bindings.get(conversationId);
    if (!sid) return null;
    const h = this.sessions.get(sid);
    if (!h) {
      this.bindings.delete(conversationId);
      return null;
    }
    return h;
  }

  async waitFor(predicate, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (predicate()) return true;
      await new Promise(r => setTimeout(r, 20));
    }
    return false;
  }

  generateConversationId() {
    return 'conv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 15);
  }

  generateSessionId() {
    return 'sess_' + uuidv4().replace(/-/g, '');
  }

  async getSession(conversationId) {
    const { handle, conversationId: cid } = await this.acquireSession(conversationId);
    return { client: handle.client, conversationId: cid };
  }

  async acquireSession(conversationId, opts = {}) {
    let cid = conversationId;

    // 当客户端未提供 conversationId 时，优先复用“最近活跃”的绑定会话
    if (!cid) {
      const latest = this.getLatestConversationId(true);
      if (latest) {
        cid = latest;
        console.log(`acquire: 使用最近会话 ${cid}`);
      }
    }

    cid = cid || this.generateConversationId();
    let handle = this.getBoundSession(cid);

    if (handle) {
      const ok = await this.waitFor(() => handle.inflight === 0 && handle.state !== 'closing', this.poolConfig.acquireTimeoutMs);
      if (!ok) {
        throw new Error('会话繁忙，请稍后重试');
      }
    } else {
      // 优先使用空闲未绑定会话
      handle = this.findFreeSession();

      // 无空闲则尝试抢占长时间空闲的绑定会话
      if (!handle) {
        const preempt = this.findPreemptableSession();
        if (preempt) {
          if (preempt.boundConvId) {
            this.bindings.delete(preempt.boundConvId);
          }
          preempt.boundConvId = null;
          handle = preempt;
          console.log(`acquire: 抢占闲置上游会话 ${handle.id}`);
        }
      }

      // 仍无则创建新上游会话
      if (!handle && this.sessions.size < this.poolConfig.maxSize) {
        handle = await this.createSessionHandle();
        console.log(`acquire: 创建上游会话 ${handle.id}`);
      }

      // 最后短暂等待空闲
      if (!handle) {
        const ok = await this.waitFor(() => {
          const h = this.findFreeSession();
          if (h) {
            handle = h;
            return true;
          }
          return false;
        }, this.poolConfig.acquireTimeoutMs);

        if (!ok) {
          throw new Error('暂无可用上游会话，请稍后重试');
        }
      }

      // 首次绑定策略：根据是否为“自动生成ID”（客户端未提供）决定是否 reset
      const autoGenerated = !!opts.autoGenerated;
      let shouldReset = false;
      if (!autoGenerated) {
        if (this.poolConfig.newChatStrategy === 'on_assign') {
          shouldReset = true;
        } else if (this.poolConfig.newChatStrategy === 'lazy_if_dirty') {
          shouldReset = (handle.historyLen > 0 || handle.state !== 'idle');
        }
      } // autoGenerated: 默认不清空，延续上游会话历史
      if (shouldReset) {
        try { await handle.client.newChat(); } catch (e) {}
      }

      this.bindings.set(cid, handle.id);
      handle.boundConvId = cid;
    }

    handle.lastActivity = Date.now();
    return { handle, conversationId: cid };
  }

  async sendMessage(conversationId, message, opts = {}) {
    const { handle, conversationId: cid } = await this.acquireSession(conversationId, opts);

    try {
      handle.inflight++;
      handle.state = 'busy';

      const response = await handle.client.sendMessage(message);

      handle.lastActivity = Date.now();
      handle.historyLen = Math.max(1, handle.historyLen);

      return { content: response, conversationId: cid };
    } catch (error) {
      handle.failCount = (handle.failCount || 0) + 1;

      const msg = String((error && error.message) || '');
      if (msg.includes('disconnected') || msg.includes('connection')) {
        this.recycleSession(handle.id);
      }
      throw error;
    } finally {
      handle.inflight = Math.max(0, handle.inflight - 1);
      handle.state = 'idle';
    }
  }

  deleteSession(idOrConversationId) {
    if (this.bindings.has(idOrConversationId)) {
      const sid = this.bindings.get(idOrConversationId);
      this.bindings.delete(idOrConversationId);
      const h = this.sessions.get(sid);
      if (h) {
        h.boundConvId = null;
        this.recycleSession(sid);
      }
      console.log(`删除会话(按对话ID): ${idOrConversationId}`);
      return;
    }

    if (this.sessions.has(idOrConversationId)) {
      this.recycleSession(idOrConversationId);
      console.log(`删除上游会话: ${idOrConversationId}`);
    }
  }

  recycleSession(sessionId) {
    const h = this.sessions.get(sessionId);
    if (!h) return;

    try {
      if (h.client && typeof h.client.close === 'function') {
        h.client.close();
      }
    } catch (_) {}

    for (const [cid, sid] of Array.from(this.bindings.entries())) {
      if (sid === sessionId) {
        this.bindings.delete(cid);
      }
    }

    this.sessions.delete(sessionId);
  }

  startCleanup() {
    setInterval(() => {
      this.cleanupExpiredSessions();
    }, this.cleanupInterval);
  }

  cleanupExpiredSessions() {
    const now = Date.now();
    let unboundCount = 0;
    let closedCount = 0;

    for (const [cid, sid] of Array.from(this.bindings.entries())) {
      const h = this.sessions.get(sid);
      if (!h) {
        this.bindings.delete(cid);
        continue;
      }
      const idle = now - h.lastActivity;
      if (h.inflight === 0 && idle > this.poolConfig.idleTTL) {
        if (h.boundConvId === cid) h.boundConvId = null;
        this.bindings.delete(cid);
        unboundCount++;
      }
    }

    for (const [sid, h] of Array.from(this.sessions.entries())) {
      if (!h.boundConvId && h.inflight === 0 && (now - h.lastActivity) > this.poolConfig.maxIdleMs) {
        this.recycleSession(sid);
        closedCount++;
      }
    }

    if (unboundCount > 0 || closedCount > 0) {
      console.log(`清理器：解绑 ${unboundCount}，关闭 ${closedCount}`);
    }
  }

  getStats() {
    const free = Array.from(this.sessions.values()).filter(h => !h.boundConvId).length;
    const busy = Array.from(this.sessions.values()).filter(h => h.boundConvId).length;

    return {
      totalSessions: this.sessions.size,
      freeSessions: free,
      busySessions: busy,
      bindings: this.bindings.size,
      sessions: Array.from(this.sessions.values()).map(h => ({
        id: h.id,
        state: h.state,
        inflight: h.inflight,
        boundConversationId: h.boundConvId || null,
        createdAt: new Date(h.createdAt).toISOString(),
        lastActivity: new Date(h.lastActivity).toISOString(),
        failCount: h.failCount || 0
      }))
    };
  }

  async healthCheck() {
    try {
      const client = new GradioClient(this.config.gradio.baseUrl, this.config.gradio);
      return await client.healthCheck();
    } catch (_) {
      return false;
    }
  }

  cleanup() {
    console.log(`清理所有会话 (${this.sessions.size} 个)`);
    for (const h of this.sessions.values()) {
      try {
        if (h.client && typeof h.client.close === 'function') {
          h.client.close();
        }
      } catch (_) {}
    }
    this.sessions.clear();
    this.bindings.clear();
  }
  // 获取最近活跃的对话ID；ignoreTTL=true 时忽略空闲时间限制
  getLatestConversationId(ignoreTTL = false) {
    const now = Date.now();
    let bestCid = null;
    let bestTs = -1;

    for (const [cid, sid] of this.bindings.entries()) {
      const h = this.sessions.get(sid);
      if (!h) continue;
      if (h.inflight !== 0) continue;
      const idle = now - h.lastActivity;
      if (ignoreTTL || idle <= this.poolConfig.idleTTL) {
        if (h.lastActivity > bestTs) {
          bestTs = h.lastActivity;
          bestCid = cid;
        }
      }
    }
    return bestCid;
  }
}

module.exports = SessionManager;