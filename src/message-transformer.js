const { v4: uuidv4 } = require('uuid');

class MessageTransformer {
    constructor() {
        this.defaultModel = 'dots-llm';
    }

    // 将 OpenAI 消息格式转换为 Gradio 格式
    transformToGradio(openaiMessages) {
        if (!Array.isArray(openaiMessages)) {
            throw new Error('消息必须是数组格式');
        }

        // 提取最后一条用户消息
        const lastUserMessage = openaiMessages
            .filter(msg => msg.role === 'user')
            .pop();

        if (!lastUserMessage) {
            throw new Error('没有找到用户消息');
        }

        // 处理复杂的内容格式（如包含图片的消息）
        const content = lastUserMessage.content;
        
        // 如果内容是数组（包含多个部分，如文本和图片）
        if (Array.isArray(content)) {
            // 提取所有文本部分并合并
            const textParts = content
                .filter(part => part.type === 'text')
                .map(part => part.text || '')
                .join('\n');
            
            // 如果有图片，添加提示
            const hasImages = content.some(part => part.type === 'image_url');
            if (hasImages) {
                return textParts + '\n[包含图片附件]';
            }
            
            return textParts;
        }
        
        // 如果是简单的字符串，直接返回
        return String(content);
    }

    // 将 Gradio 响应转换为 OpenAI 格式
    transformToOpenAI(gradioResponse, requestData = {}, conversationId) {
        const completionId = `chatcmpl-${uuidv4().replace(/-/g, '')}`;
        const timestamp = Math.floor(Date.now() / 1000);
        
        // 清理响应内容
        let content = this.cleanResponse(gradioResponse);
        
        const response = {
            id: completionId,
            object: 'chat.completion',
            created: timestamp,
            model: requestData.model || this.defaultModel,
            choices: [{
                index: 0,
                message: {
                    role: 'assistant',
                    content: content
                },
                finish_reason: 'stop'
            }],
            usage: {
                prompt_tokens: this.estimateTokens(requestData.messages || []),
                completion_tokens: this.estimateTokens(content),
                total_tokens: this.estimateTokens(requestData.messages || []) + this.estimateTokens(content)
            }
        };

        // 新增：将 conversation_id 暴露在顶层，便于客户端保存和复用
        response.conversation_id = conversationId || requestData.conversation_id || null;

        return response;
    }

    // 清理响应内容
    cleanResponse(response) {
        if (typeof response !== 'string') {
            return String(response);
        }

        return response
            .trim()
            .replace(/^\s*assistant\s*[:：]\s*/i, '') // 移除 "assistant:" 前缀
            .replace(/^\s*回答\s*[:：]\s*/i, '') // 移除 "回答:" 前缀
            .replace(/\r\n/g, '\n') // 统一换行符
            .trim();
    }

    // 简单的 token 估算
    estimateTokens(text) {
        if (Array.isArray(text)) {
            return text.reduce((total, msg) => {
                return total + this.estimateTokens(msg.content || '');
            }, 0);
        }
        
        if (typeof text !== 'string') {
            text = String(text);
        }
        
        // 简单估算：中文字符按1个token，英文单词按平均4个字符1个token
        const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
        const englishChars = text.replace(/[\u4e00-\u9fff]/g, '').length;
        
        return Math.ceil(chineseChars + englishChars / 4);
    }

    // 验证 OpenAI 请求格式
    validateOpenAIRequest(body) {
        const errors = [];

        if (!body.messages || !Array.isArray(body.messages)) {
            errors.push('缺少 messages 字段或格式不正确');
        } else {
            // 检查消息格式
            for (let i = 0; i < body.messages.length; i++) {
                const msg = body.messages[i];
                if (!msg.role || !msg.content) {
                    errors.push(`消息 ${i} 缺少 role 或 content 字段`);
                }
                if (!['system', 'user', 'assistant'].includes(msg.role)) {
                    errors.push(`消息 ${i} 的 role 值无效: ${msg.role}`);
                }
            }

            // 检查是否有用户消息
            const hasUserMessage = body.messages.some(msg => msg.role === 'user');
            if (!hasUserMessage) {
                errors.push('至少需要一条用户消息');
            }
        }

        return errors;
    }

    // 创建错误响应
    createErrorResponse(error, requestData = {}) {
        const completionId = `chatcmpl-${uuidv4().replace(/-/g, '')}`;
        const timestamp = Math.floor(Date.now() / 1000);

        return {
            id: completionId,
            object: 'chat.completion',
            created: timestamp,
            model: requestData.model || this.defaultModel,
            choices: [{
                index: 0,
                message: {
                    role: 'assistant',
                    content: `抱歉，处理您的请求时遇到了问题：${error.message}`
                },
                finish_reason: 'error'
            }],
            usage: {
                prompt_tokens: 0,
                completion_tokens: 0,
                total_tokens: 0
            }
        };
    }

    // 创建流式错误响应块
    createStreamErrorChunk(error, requestData = {}) {
        const completionId = `chatcmpl-${uuidv4().replace(/-/g, '')}`;
        const timestamp = Math.floor(Date.now() / 1000);

        return {
            id: completionId,
            object: 'chat.completion.chunk',
            created: timestamp,
            model: requestData.model || this.defaultModel,
            choices: [{
                index: 0,
                delta: {
                    content: `抱歉，处理您的请求时遇到了问题：${error.message}`
                },
                finish_reason: 'error'
            }]
        };
    }

    // 创建模型列表响应
    createModelsResponse() {
        return {
            object: 'list',
            data: [
                {
                    id: this.defaultModel,
                    object: 'model',
                    created: Math.floor(Date.now() / 1000),
                    owned_by: 'rednote-hilab',
                    permission: [],
                    root: this.defaultModel,
                    parent: null
                }
            ]
        };
    }

    // 提取对话ID（如果存在）
    extractConversationId(messages) {
        // 从消息中查找可能的对话ID标识
        for (const message of messages) {
            if (message.metadata && message.metadata.conversation_id) {
                return message.metadata.conversation_id;
            }
        }
        return null;
    }

    // 构建对话历史上下文
    buildConversationContext(messages) {
        // 将多轮对话合并为单个上下文
        const context = messages
            .filter(msg => msg.role === 'user' || msg.role === 'assistant')
            .map(msg => {
                const role = msg.role === 'user' ? '用户' : '助手';
                return `${role}: ${msg.content}`;
            })
            .join('\n\n');

        // 如果有系统消息，添加到开头
        const systemMessages = messages
            .filter(msg => msg.role === 'system')
            .map(msg => msg.content)
            .join('\n');

        if (systemMessages) {
            return `系统指令: ${systemMessages}\n\n${context}`;
        }

        return context;
    }
}

module.exports = MessageTransformer;