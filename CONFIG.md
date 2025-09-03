# 配置文件说明

## 概述

Dots Proxy Server 支持通过配置文件来自定义服务器端口、远程地址和其他设置。

## 配置文件结构

```json
{
  "server": {
    "port": 3000,           // 服务器端口号
    "host": "localhost"     // 服务器主机名
  },
  "gradio": {
    "baseUrl": "https://rednote-hilab-dots-demo.hf.space",  // 远程Gradio服务地址
    "timeout": 30000,       // 请求超时时间(毫秒)
    "retryAttempts": 3      // 重试次数
  },
  "session": {
    "timeout": 1800000,     // 会话超时时间(毫秒，默认30分钟)
    "cleanupInterval": 300000  // 清理间隔(毫秒，默认5分钟)
  },
  "logging": {
    "level": "info",        // 日志级别
    "enableRequestLogging": true  // 是否启用请求日志
  }
}
```

## 使用方法

### 1. 使用默认配置文件
```bash
node src/server.js
```
自动加载 `config.json` 配置文件。

### 2. 使用自定义配置文件
```bash
node src/server.js path/to/your/config.json
```

### 3. 通过环境变量覆盖端口
```bash
PORT=8080 node src/server.js
```

## 配置优先级

端口配置的优先级（从高到低）：
1. 命令行参数（构造函数port参数）
2. 环境变量 `PORT`
3. 配置文件中的 `server.port`
4. 默认值 3000

## 示例

### 测试配置
使用提供的测试配置文件：
```bash
node src/server.js config-test.json
```

这将启动服务器在8080端口，使用不同的远程地址，并设置15分钟的会话超时。

### 生产环境配置
```json
{
  "server": {
    "port": 80,
    "host": "0.0.0.0"
  },
  "gradio": {
    "baseUrl": "https://your-gradio-instance.com",
    "timeout": 60000,
    "retryAttempts": 5
  },
  "session": {
    "timeout": 3600000,
    "cleanupInterval": 600000
  }
}
```

## 配置验证

启动时服务器会显示加载的配置信息：
- 📍 服务地址
- 🔗 远程地址  
- ⏰ 会话超时时间

确保这些信息与您的期望配置一致。