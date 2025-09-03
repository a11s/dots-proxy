const { v4: uuidv4 } = require('uuid');

class GradioClient {
    constructor(baseUrl = 'https://rednote-hilab-dots-demo.hf.space', config = null) {
        this.config = config || {
            timeout: 30000,
            retryAttempts: 3
        };
        
        this.baseUrl = baseUrl;
        this.client = null;
        this.sessionId = uuidv4();
        this.Client = null; // 存储导入的 Client 类
    }

    // 动态导入 @gradio/client
    async loadGradioClient() {
        if (!this.Client) {
            const module = await import('@gradio/client');
            this.Client = module.Client;
        }
        return this.Client;
    }

    // 初始化会话
    async initialize() {
        try {
            console.log('初始化 Gradio 会话...');
            
            // 动态导入并使用官方 Gradio 客户端连接
            const Client = await this.loadGradioClient();
            this.client = await Client.connect(this.baseUrl);
            
            console.log('✓ Gradio 会话初始化成功');
            console.log('  服务器:', this.baseUrl);
            
            return true;
            
        } catch (error) {
            console.error('初始化失败:', error.message);
            throw error;
        }
    }

    // 发送消息
    async sendMessage(message) {
        try {
            if (!this.client) {
                await this.initialize();
            }

            console.log('发送消息:', message);

            // 使用官方客户端的 predict 方法调用 /submit 端点
            const result = await this.client.predict("/submit", {
                sender_value: message,  // 根据 API 文档，submit 端点需要 sender_value 参数
            });

            console.log('✓ 收到服务器响应');
            
            // 从响应中提取实际的聊天回复
            // 响应格式: data[5].items 包含聊天历史
            if (result && result.data && result.data.length > 5) {
                const chatItems = result.data[5];
                if (chatItems && chatItems.items && Array.isArray(chatItems.items)) {
                    // 查找最后一个 assistant 角色的消息
                    const assistantMessages = chatItems.items.filter(item => item.role === 'assistant');
                    if (assistantMessages.length > 0) {
                        const lastAssistant = assistantMessages[assistantMessages.length - 1];
                        return lastAssistant.content || '收到回复但内容为空';
                    }
                }
            }
            
            return '收到回复但内容为空';

        } catch (error) {
            console.error('发送消息失败:', error.message);
            
            // 如果连接断开，尝试重新初始化
            if (error.message.includes('disconnected') || error.message.includes('connection')) {
                console.log('连接断开，尝试重新连接...');
                this.client = null;
                return await this.sendMessage(message);
            }
            
            throw error;
        }
    }

    // 发送消息（流式响应版本）
    async sendMessageWithStream(message, onChunk) {
        try {
            if (!this.client) {
                await this.initialize();
            }

            console.log('发送消息（流式）:', message);

            // 使用官方客户端的 submit 方法获取流式响应
            const submission = this.client.submit("/submit", {
                sender_value: message,
            });

            let fullResponse = '';
            let previousContent = '';
            
            // 监听数据事件
            for await (const msg of submission) {
                if (msg.type === 'data') {
                    // 从响应中提取聊天内容
                    if (msg.data && msg.data.length > 5) {
                        const chatItems = msg.data[5];
                        if (chatItems && chatItems.items && Array.isArray(chatItems.items)) {
                            // 查找最后一个 assistant 角色的消息
                            const assistantMessages = chatItems.items.filter(item => item.role === 'assistant');
                            if (assistantMessages.length > 0) {
                                const lastAssistant = assistantMessages[assistantMessages.length - 1];
                                const currentContent = lastAssistant.content || '';
                                
                                // 只在内容有更新时调用回调
                                if (currentContent !== previousContent) {
                                    fullResponse = currentContent;
                                    if (onChunk && currentContent.length > previousContent.length) {
                                        // 只发送新增的部分
                                        const newChunk = currentContent.substring(previousContent.length);
                                        onChunk(newChunk);
                                    }
                                    previousContent = currentContent;
                                }
                                
                                // 检查是否已经完成
                                if (lastAssistant.meta && lastAssistant.meta.end) {
                                    console.log('✓ 流式响应完成');
                                    break;
                                }
                            }
                        }
                    }
                }
                
                if (msg.type === 'status') {
                    if (msg.stage === 'complete') {
                        console.log('✓ 流式响应完成');
                        break;
                    }
                    if (msg.stage === 'error') {
                        throw new Error('流式响应出错');
                    }
                }
            }
            
            return fullResponse || '收到回复但内容为空';

        } catch (error) {
            console.error('发送消息失败:', error.message);
            
            // 如果连接断开，尝试重新初始化
            if (error.message.includes('disconnected') || error.message.includes('connection')) {
                console.log('连接断开，尝试重新连接...');
                this.client = null;
                return await this.sendMessageWithStream(message, onChunk);
            }
            
            throw error;
        }
    }

    // 创建新对话
    async newChat() {
        try {
            if (!this.client) {
                await this.initialize();
            }

            // 调用 new_chat 端点
            await this.client.predict("/new_chat", {});

            console.log('✓ 新对话创建成功');

        } catch (error) {
            console.error('创建新对话失败:', error.message);
            // 不抛出错误，因为这不是关键操作
        }
    }

    // 健康检查
    async healthCheck() {
        try {
            // 动态导入并尝试连接到服务器
            const Client = await this.loadGradioClient();
            const testClient = await Client.connect(this.baseUrl);
            
            // 检查连接是否成功
            if (testClient) {
                // 关闭测试连接
                if (typeof testClient.close === 'function') {
                    testClient.close();
                }
                return true;
            }
            return false;
        } catch (error) {
            return false;
        }
    }

    // 关闭连接
    close() {
        if (this.client) {
            // @gradio/client 可能有 close 方法
            if (typeof this.client.close === 'function') {
                this.client.close();
            }
            this.client = null;
        }
    }
}

module.exports = GradioClient;