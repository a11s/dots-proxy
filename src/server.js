const express = require('express');
const fs = require('fs');
const path = require('path');
const SessionManager = require('./session-manager');
const MessageTransformer = require('./message-transformer');

class DotsProxyServer {
    constructor(configPath = null, port = null) {
        // 加载配置文件
        this.config = this.loadConfig(configPath);
        
        // 端口优先级：参数 > 环境变量 > 配置文件 > 默认值
        this.port = port || process.env.PORT || this.config.server.port || 3000;
        
        this.app = express();
        this.sessionManager = new SessionManager(this.config);
        this.transformer = new MessageTransformer();
        
        this.setupMiddleware();
        this.setupRoutes();
        this.setupErrorHandling();
    }

    // 加载配置文件
    loadConfig(configPath) {
        try {
            // 确定配置文件路径
            const defaultConfigPath = path.join(__dirname, '../config.json');
            const finalConfigPath = configPath || defaultConfigPath;
            
            console.log(`加载配置文件: ${finalConfigPath}`);
            
            if (!fs.existsSync(finalConfigPath)) {
                console.warn(`配置文件不存在: ${finalConfigPath}，使用默认配置`);
                return this.getDefaultConfig();
            }
            
            const configContent = fs.readFileSync(finalConfigPath, 'utf8');
            const config = JSON.parse(configContent);
            
            console.log('✓ 配置文件加载成功');
            return config;
            
        } catch (error) {
            console.error('配置文件加载失败:', error.message);
            console.log('使用默认配置');
            return this.getDefaultConfig();
        }
    }

    // 获取默认配置
    getDefaultConfig() {
        return {
            server: {
                port: 3000,
                host: "localhost"
            },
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
            },
            logging: {
                level: "info",
                enableRequestLogging: true
            }
        };
    }

    // 设置中间件
    setupMiddleware() {
        // JSON 解析
        this.app.use(express.json({ limit: '10mb' }));
        
        // CORS 支持
        this.app.use((req, res, next) => {
            res.header('Access-Control-Allow-Origin', '*');
            res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
            res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Conversation-Id');
            if (req.method === 'OPTIONS') {
                res.sendStatus(200);
            } else {
                next();
            }
        });

        // 请求日志
        this.app.use((req, res, next) => {
            const timestamp = new Date().toISOString();
            console.log(`[${timestamp}] ${req.method} ${req.path}`);
            next();
        });
    }

    // 设置路由
    setupRoutes() {
        // 健康检查
        this.app.get('/health', async (req, res) => {
            try {
                const isHealthy = await this.sessionManager.healthCheck();
                const stats = this.sessionManager.getStats();
                
                res.json({
                    status: isHealthy ? 'healthy' : 'degraded',
                    timestamp: new Date().toISOString(),
                    uptime: process.uptime(),
                    sessions: stats.totalSessions,
                    memory: process.memoryUsage(),
                    version: require('../package.json').version
                });
            } catch (error) {
                res.status(500).json({
                    status: 'unhealthy',
                    error: error.message
                });
            }
        });

        // OpenAI 兼容的聊天完成端点
        this.app.post('/v1/chat/completions', async (req, res) => {
            try {
                await this.handleChatCompletions(req, res);
            } catch (error) {
                console.error('聊天完成处理失败:', error);
                const errorResponse = this.transformer.createErrorResponse(error, req.body);
                res.status(500).json(errorResponse);
            }
        });

        // 模型列表端点
        this.app.get('/v1/models', (req, res) => {
            res.json(this.transformer.createModelsResponse());
        });

        // 会话管理端点
        this.app.get('/v1/sessions', (req, res) => {
            const stats = this.sessionManager.getStats();
            res.json(stats);
        });

        this.app.delete('/v1/sessions/:id', (req, res) => {
            const sessionId = req.params.id;
            this.sessionManager.deleteSession(sessionId);
            res.json({ message: '会话已删除', sessionId });
        });

        this.app.delete('/v1/sessions', (req, res) => {
            this.sessionManager.cleanup();
            res.json({ message: '所有会话已清理' });
        });

        // 根路径
        this.app.get('/', (req, res) => {
            res.json({
                name: 'Dots Proxy Server',
                version: require('../package.json').version,
                description: '轻量级的 HuggingFace Dots Demo API 代理服务器，提供 OpenAI 兼容接口',
                endpoints: {
                    chat: 'POST /v1/chat/completions',
                    models: 'GET /v1/models',
                    health: 'GET /health',
                    sessions: 'GET /v1/sessions'
                },
                documentation: 'https://github.com/dots-proxy'
            });
        });

        // 404 处理
        this.app.use('*', (req, res) => {
            res.status(404).json({
                error: {
                    message: `路径 ${req.originalUrl} 不存在`,
                    type: 'invalid_request_error',
                    code: 'not_found'
                }
            });
        });
    }

    // 处理聊天完成请求
    async handleChatCompletions(req, res) {
        const startTime = Date.now();
        
        // 验证请求格式
        const validationErrors = this.transformer.validateOpenAIRequest(req.body);
        if (validationErrors.length > 0) {
            return res.status(400).json({
                error: {
                    message: validationErrors.join('; '),
                    type: 'invalid_request_error',
                    code: 'invalid_format'
                }
            });
        }

        // 检查是否要求流式响应
        const isStreaming = req.body.stream === true;
        
        // 提取对话ID（Header > Body > Messages.metadata），并进行规范化（过滤 'new'/'null'/'undefined'/空串）
        const normalizeConvId = (v) => {
            if (v === undefined || v === null) return null;
            const s = String(v).trim();
            if (!s) return null;
            const lower = s.toLowerCase();
            if (lower === 'new' || lower === 'null' || lower === 'undefined') return null;
            return s;
        };
        const headerConvId = normalizeConvId(req.headers['x-conversation-id']);
        const bodyConvId = normalizeConvId(req.body.conversation_id);
        const metaConvId = normalizeConvId(this.transformer.extractConversationId(req.body.messages));
        let conversationId = headerConvId || bodyConvId || metaConvId;
        const clientProvided = !!conversationId;
        const autoGenerated = !clientProvided;

        // 若未提供 conversation_id，尝试复用“最近活跃”的对话（忽略TTL，尽可能复用）
        if (!conversationId && typeof this.sessionManager.getLatestConversationId === 'function') {
            const latest = this.sessionManager.getLatestConversationId(true);
            if (latest) {
                conversationId = latest;
                console.log(`复用最近会话: ${conversationId}`);
            }
        }
        
        // 转换消息格式
        const gradioMessage = this.transformer.transformToGradio(req.body.messages);
        
        // 安全地获取消息预览
        const messagePreview = String(gradioMessage).substring(0, 100);
        console.log(`处理${isStreaming ? '流式' : ''}聊天请求 (${conversationId || 'new'}): ${messagePreview}...`);

        if (isStreaming) {
            // 处理流式响应
            await this.handleStreamingResponse(req, res, conversationId, gradioMessage, startTime, autoGenerated);
        } else {
            // 处理普通响应
            await this.handleRegularResponse(req, res, conversationId, gradioMessage, startTime, autoGenerated);
        }
    }

    // 处理普通响应
    async handleRegularResponse(req, res, conversationId, gradioMessage, startTime, autoGenerated) {
        try {
            // 发送消息到 Gradio（带会话复用）
            const { content, conversationId: finalConvId } = await this.sessionManager.sendMessage(conversationId, gradioMessage, { autoGenerated });
            
            // 转换响应格式并附加 conversation_id
            const openaiResponse = this.transformer.transformToOpenAI(content, req.body, finalConvId);
            
            const duration = Date.now() - startTime;
            console.log(`✓ 请求完成 (${duration}ms): ${openaiResponse.choices[0].message.content.substring(0, 100)}...`);
            
            res.json(openaiResponse);
            
        } catch (error) {
            const duration = Date.now() - startTime;
            console.error(`✗ 请求失败 (${duration}ms):`, error.message);
            
            const errorResponse = this.transformer.createErrorResponse(error, req.body);
            res.status(500).json(errorResponse);
        }
    }

    // 处理流式响应
    async handleStreamingResponse(req, res, conversationId, gradioMessage, startTime, autoGenerated) {
        // 设置 SSE 响应头
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Cache-Control'
        });

        try {
            // 发送消息到 Gradio（带会话复用）
            const { content, conversationId: finalConvId } = await this.sessionManager.sendMessage(conversationId, gradioMessage, { autoGenerated });

            // SSE 首帧：meta（包含 conversation_id）
            res.write(`data: ${JSON.stringify({event: 'meta', conversation_id: finalConvId})}\n\n`);
            
            // 将响应分块发送
            await this.streamResponse(res, content, req.body);
            
            const duration = Date.now() - startTime;
            console.log(`✓ 流式请求完成 (${duration}ms)`);
            
        } catch (error) {
            const duration = Date.now() - startTime;
            console.error(`✗ 流式请求失败 (${duration}ms):`, error.message);
            
            // 发送错误事件
            const errorChunk = this.transformer.createStreamErrorChunk(error, req.body);
            res.write(`data: ${JSON.stringify(errorChunk)}\n\n`);
        }
        
        // 发送结束信号
        res.write('data: [DONE]\n\n');
        res.end();
    }

    // 流式发送响应
    async streamResponse(res, content, requestData) {
        const completionId = `chatcmpl-${require('uuid').v4().replace(/-/g, '')}`;
        const timestamp = Math.floor(Date.now() / 1000);
        
        // 将内容分词（简单分割）
        const words = content.split('');
        const chunkSize = 2; // 每次发送2个字符
        
        for (let i = 0; i < words.length; i += chunkSize) {
            const chunk = words.slice(i, i + chunkSize).join('');
            const isLast = i + chunkSize >= words.length;
            
            const streamChunk = {
                id: completionId,
                object: 'chat.completion.chunk',
                created: timestamp,
                model: requestData.model || 'dots-llm',
                choices: [{
                    index: 0,
                    delta: {
                        content: chunk
                    },
                    finish_reason: isLast ? 'stop' : null
                }]
            };
            
            res.write(`data: ${JSON.stringify(streamChunk)}\n\n`);
            
            // 模拟打字效果
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    }

    // 设置错误处理
    setupErrorHandling() {
        // 未捕获的异常处理
        process.on('uncaughtException', (error) => {
            console.error('未捕获的异常:', error);
            process.exit(1);
        });

        process.on('unhandledRejection', (reason, promise) => {
            console.error('未处理的 Promise 拒绝:', reason);
        });

        // 优雅关闭
        process.on('SIGINT', () => {
            console.log('\n收到 SIGINT 信号，正在优雅关闭...');
            this.sessionManager.cleanup();
            process.exit(0);
        });

        process.on('SIGTERM', () => {
            console.log('收到 SIGTERM 信号，正在优雅关闭...');
            this.sessionManager.cleanup();
            process.exit(0);
        });
    }

    // 启动服务器
    start() {
        return new Promise((resolve) => {
            this.server = this.app.listen(this.port, () => {
                console.log('🚀 Dots Proxy Server 启动成功!');
                console.log(`📍 服务地址: http://localhost:${this.port}`);
                console.log(`🏥 健康检查: http://localhost:${this.port}/health`);
                console.log(`💬 聊天 API: http://localhost:${this.port}/v1/chat/completions`);
                console.log(`📋 模型列表: http://localhost:${this.port}/v1/models`);
                console.log(`🔗 远程地址: ${this.config.gradio.baseUrl}`);
                console.log(`⏰ 会话超时: ${this.config.session.timeout / 1000 / 60}分钟`);
                console.log('');
                console.log('服务器已准备好接收请求...');
                resolve(this.server);
            });
        });
    }

    // 停止服务器
    stop() {
        if (this.server) {
            this.server.close();
            this.sessionManager.cleanup();
        }
    }
}

// 如果直接运行此文件，启动服务器
if (require.main === module) {
    // 支持通过命令行参数指定配置文件路径
    const configPath = process.argv[2]; // node server.js [config-path]
    const server = new DotsProxyServer(configPath);
    server.start().catch(console.error);
}

module.exports = DotsProxyServer;