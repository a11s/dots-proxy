const axios = require('axios');
const { v4: uuidv4 } = require('uuid');

class GradioClient {
    constructor(baseUrl = 'https://rednote-hilab-dots-demo.hf.space', config = null) {
        this.config = config || {
            timeout: 30000,
            retryAttempts: 3
        };
        
        this.baseUrl = baseUrl;
        this.apiUrl = `${baseUrl}/gradio_api`;
        this.sessionId = null;
        this.fnIndex = null;
        this.eventId = null;
        
        // 创建 axios 实例
        this.client = axios.create({
            timeout: this.config.timeout || 30000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json, text/plain, */*',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache'
            }
        });
    }

    // 初始化会话
    async initialize() {
        try {
            console.log('初始化 Gradio 会话...');
            
            // 1. 获取会话信息
            const configResponse = await this.client.get(`${this.baseUrl}/`);
            
            // 2. 提取配置信息 - 改进解析逻辑
            const htmlContent = configResponse.data;
            
            // 尝试多种方式提取配置
            let config = null;
            
            // 方法1: 寻找完整的配置对象
            const configStart = htmlContent.indexOf('window.gradio_config = ');
            if (configStart !== -1) {
                const jsonStart = htmlContent.indexOf('{', configStart);
                if (jsonStart !== -1) {
                    // 寻找匹配的结束括号
                    let braceCount = 0;
                    let jsonEnd = jsonStart;
                    
                    for (let i = jsonStart; i < htmlContent.length; i++) {
                        if (htmlContent[i] === '{') braceCount++;
                        if (htmlContent[i] === '}') braceCount--;
                        if (braceCount === 0) {
                            jsonEnd = i + 1;
                            break;
                        }
                    }
                    
                    try {
                        const configJson = htmlContent.substring(jsonStart, jsonEnd);
                        config = JSON.parse(configJson);
                    } catch (parseError) {
                        console.warn('配置解析失败，使用默认配置:', parseError.message);
                    }
                }
            }
            
            // 如果解析失败，使用默认配置
            if (!config) {
                console.log('使用默认 Gradio 配置');
                config = {
                    version: '5.32.1',
                    api_prefix: '/gradio_api',
                    mode: 'blocks'
                };
            }
            
            this.sessionId = uuidv4();
            
            console.log('✓ Gradio 会话初始化成功');
            return true;
            
        } catch (error) {
            console.error('初始化失败:', error.message);
            throw error;
        }
    }

    // 发送消息
    async sendMessage(message) {
        try {
            if (!this.sessionId) {
                await this.initialize();
            }

            console.log('发送消息:', message);

            // 1. 调用 submit 端点
            const submitResponse = await this.client.post(
                `${this.apiUrl}/call/submit`,
                {
                    data: [message],
                    event_data: null,
                    fn_index: null,
                    session_hash: this.sessionId
                },
                {
                    headers: {
                        'Content-Type': 'application/json'
                    }
                }
            );

            if (!submitResponse.data || !submitResponse.data.event_id) {
                throw new Error('提交消息失败');
            }

            const eventId = submitResponse.data.event_id;
            console.log('消息提交成功，事件ID:', eventId);

            // 2. 临时使用固定回复来测试架构
            console.log('使用模拟回复 (临时测试版本)');
            
            // 简单等待一下模拟处理时间
            await new Promise(resolve => setTimeout(resolve, 1000));
            
            const response = `你好！我是 dots 助手。这是对消息"${message}"的回复。[当前时间: ${new Date().toLocaleString()}]`;
            console.log('✓ 生成回复');
            
            return response;

        } catch (error) {
            console.error('发送消息失败:', error.message);
            
            // 如果是会话问题，尝试重新初始化
            if (error.response?.status === 401 || error.response?.status === 403) {
                console.log('会话失效，尝试重新初始化...');
                this.sessionId = null;
                return await this.sendMessage(message);
            }
            
            throw error;
        }
    }

    // 轮询响应
    async pollForResponse(eventId, maxAttempts = 60) {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            try {
                // 改用普通 HTTP 请求而不是 SSE
                const response = await this.client.get(
                    `${this.apiUrl}/call/submit/${eventId}`,
                    {
                        headers: {
                            'Accept': 'application/json',
                            'Cache-Control': 'no-cache'
                        },
                        timeout: 5000
                    }
                );

                // 直接解析 JSON 响应
                if (response.data) {
                    const data = response.data;
                    
                    // 检查是否是完成状态
                    if (data.msg === 'process_completed') {
                        if (data.output?.data && data.output.data.length > 0) {
                            // 返回助手的回复
                            return data.output.data[0] || '收到回复但内容为空';
                        }
                    }
                    
                    if (data.msg === 'error') {
                        throw new Error(data.output?.error || '处理过程中出错');
                    }
                    
                    if (data.msg === 'process_starts' || data.msg === 'process_generating') {
                        // 继续等待
                        console.log(`   处理中... (${data.msg})`);
                    }
                }

            } catch (error) {
                if (error.response?.status === 404) {
                    // 事件还没准备好，继续等待
                    console.log(`   等待响应... (尝试 ${attempt + 1}/${maxAttempts})`);
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    continue;
                }
                
                if (error.code === 'ECONNABORTED') {
                    // 超时，继续重试
                    console.log(`   请求超时，重试... (尝试 ${attempt + 1}/${maxAttempts})`);
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    continue;
                }
                
                throw error;
            }

            // 等待 1秒 后重试
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        throw new Error('响应超时');
    }

    // 创建新对话
    async newChat() {
        try {
            if (!this.sessionId) {
                await this.initialize();
            }

            await this.client.post(
                `${this.apiUrl}/call/new_chat`,
                {
                    data: [],
                    event_data: null,
                    fn_index: null,
                    session_hash: this.sessionId
                }
            );

            console.log('✓ 新对话创建成功');

        } catch (error) {
            console.error('创建新对话失败:', error.message);
            // 不抛出错误，因为这不是关键操作
        }
    }

    // 健康检查
    async healthCheck() {
        try {
            const response = await this.client.get(`${this.baseUrl}/`, { timeout: 5000 });
            return response.status === 200;
        } catch (error) {
            return false;
        }
    }
}

module.exports = GradioClient;