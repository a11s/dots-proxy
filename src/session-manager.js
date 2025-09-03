const GradioClient = require('./gradio-client');

class SessionManager {
    constructor(config = null) {
        this.config = config || this.getDefaultConfig();
        this.sessions = new Map(); // conversationId -> GradioClient
        this.sessionTimeout = this.config.session.timeout || 30 * 60 * 1000; // 30分钟超时
        this.cleanupInterval = this.config.session.cleanupInterval || 5 * 60 * 1000; // 5分钟清理一次
        
        // 启动定期清理
        this.startCleanup();
    }

    // 获取默认配置
    getDefaultConfig() {
        return {
            gradio: {
                baseUrl: "https://rednote-hilab-dots-demo.hf.space",
                timeout: 30000,
                retryAttempts: 3
            },
            session: {
                timeout: 1800000,
                cleanupInterval: 300000
            }
        };
    }

    // 获取或创建会话
    async getSession(conversationId) {
        if (!conversationId) {
            conversationId = this.generateConversationId();
        }

        // 检查现有会话
        if (this.sessions.has(conversationId)) {
            const session = this.sessions.get(conversationId);
            session.lastActivity = Date.now();
            return { client: session.client, conversationId };
        }

        // 创建新会话
        console.log(`创建新会话: ${conversationId}`);
        const client = new GradioClient(this.config.gradio.baseUrl, this.config.gradio);
        
        try {
            await client.initialize();
            await client.newChat();
            
            this.sessions.set(conversationId, {
                client: client,
                createdAt: Date.now(),
                lastActivity: Date.now()
            });

            console.log(`✓ 会话创建成功: ${conversationId}`);
            return { client, conversationId };
            
        } catch (error) {
            console.error(`会话创建失败: ${conversationId}`, error.message);
            throw new Error(`无法创建会话: ${error.message}`);
        }
    }

    // 发送消息
    async sendMessage(conversationId, message) {
        const { client } = await this.getSession(conversationId);
        
        try {
            const response = await client.sendMessage(message);
            return response;
        } catch (error) {
            // 如果发送失败，删除会话以便下次重新创建
            this.deleteSession(conversationId);
            throw error;
        }
    }

    // 删除会话
    deleteSession(conversationId) {
        if (this.sessions.has(conversationId)) {
            console.log(`删除会话: ${conversationId}`);
            this.sessions.delete(conversationId);
        }
    }

    // 生成对话ID
    generateConversationId() {
        return 'conv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 15);
    }

    // 启动清理过程
    startCleanup() {
        setInterval(() => {
            this.cleanupExpiredSessions();
        }, this.cleanupInterval);
    }

    // 清理过期会话
    cleanupExpiredSessions() {
        const now = Date.now();
        let cleanedCount = 0;

        for (const [conversationId, session] of this.sessions.entries()) {
            if (now - session.lastActivity > this.sessionTimeout) {
                this.deleteSession(conversationId);
                cleanedCount++;
            }
        }

        if (cleanedCount > 0) {
            console.log(`清理了 ${cleanedCount} 个过期会话`);
        }
    }

    // 获取会话统计
    getStats() {
        return {
            totalSessions: this.sessions.size,
            sessions: Array.from(this.sessions.entries()).map(([id, session]) => ({
                id,
                createdAt: new Date(session.createdAt).toISOString(),
                lastActivity: new Date(session.lastActivity).toISOString(),
                age: Date.now() - session.createdAt
            }))
        };
    }

    // 健康检查
    async healthCheck() {
        try {
            // 创建临时客户端进行健康检查
            const client = new GradioClient(this.config.gradio.baseUrl, this.config.gradio);
            return await client.healthCheck();
        } catch (error) {
            return false;
        }
    }

    // 清理所有会话
    cleanup() {
        console.log(`清理所有会话 (${this.sessions.size} 个)`);
        this.sessions.clear();
    }
}

module.exports = SessionManager;