# Dots Proxy Server

一个轻量级的代理服务器，用于访问 HuggingFace Dots Demo API，并提供完全兼容 OpenAI 的 API 接口。

## 特性

- ✅ **OpenAI 兼容** - 可直接替换 OpenAI API 调用
- 🚀 **即开即用** - 一条命令启动服务
- 💡 **轻量级设计** - 最小依赖，低资源占用
- 🔄 **自动会话管理** - 智能会话复用和清理
- 🛡️ **错误恢复** - 自动重试和会话重建
- 📊 **实时监控** - 内置健康检查和统计

## 快速开始

### 1. 安装依赖

```bash
cd dots-proxy
npm install
```

### 2. 启动服务器

```bash
npm start
```

服务器将在 `http://localhost:3000` 启动

### 3. 测试连接

```bash
curl http://localhost:3000/health
```

## API 使用

### 聊天完成 API

与 OpenAI ChatGPT API 完全兼容，支持普通和流式响应：

#### 普通响应
```bash
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "dots-llm",
    "messages": [
      {"role": "user", "content": "你好"}
    ]
  }'
```

#### 流式响应 (Server-Sent Events)
```bash
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "dots-llm",
    "messages": [
      {"role": "user", "content": "你好"}
    ],
    "stream": true
  }'
```

### 模型列表

```bash
curl http://localhost:3000/v1/models
```

### 健康检查

```bash
curl http://localhost:3000/health
```

### 会话管理

```bash
# 查看活跃会话
curl http://localhost:3000/v1/sessions

# 删除特定会话
curl -X DELETE http://localhost:3000/v1/sessions/{session_id}

# 清理所有会话
curl -X DELETE http://localhost:3000/v1/sessions
```

## 代码示例

### JavaScript (Node.js)

#### 普通响应
```javascript
const axios = require('axios');

async function chatWithDots() {
    try {
        const response = await axios.post('http://localhost:3000/v1/chat/completions', {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '你好，请介绍一下自己' }
            ],
            max_tokens: 2048,
            temperature: 0.7
        });

        console.log('AI 回复:', response.data.choices[0].message.content);
    } catch (error) {
        console.error('请求失败:', error.response?.data || error.message);
    }
}

chatWithDots();
```

#### 流式响应
```javascript
const axios = require('axios');

async function streamChatWithDots() {
    try {
        const response = await axios.post('http://localhost:3000/v1/chat/completions', {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '请流式回复' }
            ],
            stream: true
        }, {
            responseType: 'stream'
        });

        console.log('开始接收流式数据:');
        
        response.data.on('data', (chunk) => {
            const lines = chunk.toString().split('\n');
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const data = line.slice(6).trim();
                    if (data === '[DONE]') {
                        console.log('\n流式传输完成!');
                        return;
                    }
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.choices?.[0]?.delta?.content) {
                            process.stdout.write(parsed.choices[0].delta.content);
                        }
                    } catch (e) {
                        // 忽略解析错误
                    }
                }
            }
        });
    } catch (error) {
        console.error('流式请求失败:', error.message);
    }
}

streamChatWithDots();
```

### Python

```python
import requests

def chat_with_dots():
    url = "http://localhost:3000/v1/chat/completions"
    
    payload = {
        "model": "dots-llm",
        "messages": [
            {"role": "user", "content": "你好，请介绍一下自己"}
        ],
        "max_tokens": 2048,
        "temperature": 0.7
    }
    
    try:
        response = requests.post(url, json=payload)
        response.raise_for_status()
        
        result = response.json()
        print("AI 回复:", result['choices'][0]['message']['content'])
        
    except requests.exceptions.RequestException as e:
        print("请求失败:", e)

chat_with_dots()
```

### 替换 OpenAI API

如果你已经在使用 OpenAI API，只需要修改 base URL：

```javascript
// 原来的 OpenAI 配置
const openai = new OpenAI({
    apiKey: 'your-api-key',
    baseURL: 'https://api.openai.com/v1'
});

// 修改为使用 Dots Proxy
const openai = new OpenAI({
    apiKey: 'any-key',  // 可以是任意字符串
    baseURL: 'http://localhost:3000/v1'
});

// 其他代码保持不变
const completion = await openai.chat.completions.create({
    model: 'dots-llm',
    messages: [
        { role: 'user', content: '你好' }
    ]
});
```

## 环境变量

可以通过环境变量自定义配置：

```bash
# 端口号 (默认: 3000)
PORT=8080

# 启动服务器
npm start
```

## 开发模式

开发时可以使用自动重载：

```bash
npm run dev
```

## 测试

运行测试套件：

```bash
# 运行完整测试（需要服务器运行在 localhost:3000）
npm test

# 运行流式传输测试
node test/test-streaming.js

# 运行详细的 Gradio 客户端测试
node test/test-gradio-detailed.js

# 运行真实响应测试
node test/test-real-response.js
```

## API 响应格式

### 成功响应

```json
{
  "id": "chatcmpl-xxx",
  "object": "chat.completion",
  "created": 1234567890,
  "model": "dots-llm",
  "choices": [{
    "index": 0,
    "message": {
      "role": "assistant",
      "content": "你好！我是 dots..."
    },
    "finish_reason": "stop"
  }],
  "usage": {
    "prompt_tokens": 2,
    "completion_tokens": 8,
    "total_tokens": 10
  }
}
```

### 错误响应

```json
{
  "error": {
    "message": "错误描述",
    "type": "invalid_request_error",
    "code": "invalid_format"
  }
}
```

## 注意事项

1. **网络连接**: 确保服务器能够访问 `https://rednote-hilab-dots-demo.hf.space`
2. **会话管理**: 服务器会自动管理会话，无需手动处理
3. **错误重试**: 遇到网络错误会自动重试，会话失效会自动重建
4. **内存使用**: 会话数据存储在内存中，重启服务器会清空所有会话
5. **速率限制**: 请遵守目标服务的使用限制，避免过于频繁的请求

## 故障排除

### 服务器无法启动

```bash
# 检查端口是否被占用
netstat -an | grep :3000

# 使用其他端口
PORT=8080 npm start
```

### 连接 Dots Demo 失败

```bash
# 检查网络连接
curl -I https://rednote-hilab-dots-demo.hf.space

# 查看服务器日志
npm start
```

### 会话过多导致内存不足

```bash
# 清理所有会话
curl -X DELETE http://localhost:3000/v1/sessions
```

## 许可证

MIT License

## 贡献

欢迎提交 Issue 和 Pull Request！

## 更新日志

### v1.0.0
- 首次发布
- 支持 OpenAI 兼容的聊天完成 API
- 自动会话管理
- 错误处理和重试机制
- 健康检查和监控端点