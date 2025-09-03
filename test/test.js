const axios = require('axios');

class DotsProxyTester {
    constructor(baseUrl = 'http://localhost:3000') {
        this.baseUrl = baseUrl;
        this.testResults = [];
    }

    // 运行测试
    async runTest(name, testFn) {
        console.log(`\n🧪 测试: ${name}`);
        const startTime = Date.now();
        
        try {
            await testFn();
            const duration = Date.now() - startTime;
            console.log(`✅ 通过 (${duration}ms)`);
            this.testResults.push({ name, status: 'PASS', duration });
        } catch (error) {
            const duration = Date.now() - startTime;
            console.log(`❌ 失败 (${duration}ms): ${error.message}`);
            this.testResults.push({ name, status: 'FAIL', duration, error: error.message });
        }
    }

    // 测试健康检查
    async testHealthCheck() {
        const response = await axios.get(`${this.baseUrl}/health`);
        
        if (response.status !== 200) {
            throw new Error(`期望状态码 200，得到 ${response.status}`);
        }
        
        if (!response.data.status) {
            throw new Error('健康检查响应缺少 status 字段');
        }
        
        console.log(`   状态: ${response.data.status}`);
        console.log(`   运行时间: ${Math.round(response.data.uptime)}秒`);
        console.log(`   活跃会话: ${response.data.sessions}`);
    }

    // 测试模型列表
    async testModelsList() {
        const response = await axios.get(`${this.baseUrl}/v1/models`);
        
        if (response.status !== 200) {
            throw new Error(`期望状态码 200，得到 ${response.status}`);
        }
        
        if (!response.data.data || !Array.isArray(response.data.data)) {
            throw new Error('模型列表响应格式不正确');
        }
        
        console.log(`   可用模型: ${response.data.data.length} 个`);
    }

    // 测试基本聊天
    async testBasicChat() {
        const requestData = {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '你好，请简单回复一下' }
            ]
        };

        const response = await axios.post(`${this.baseUrl}/v1/chat/completions`, requestData);
        
        if (response.status !== 200) {
            throw new Error(`期望状态码 200，得到 ${response.status}`);
        }
        
        const data = response.data;
        
        // 验证响应格式
        if (!data.choices || !Array.isArray(data.choices) || data.choices.length === 0) {
            throw new Error('响应缺少 choices 字段或格式不正确');
        }
        
        if (!data.choices[0].message || !data.choices[0].message.content) {
            throw new Error('响应消息格式不正确');
        }
        
        const reply = data.choices[0].message.content;
        console.log(`   回复长度: ${reply.length} 字符`);
        console.log(`   回复预览: ${reply.substring(0, 50)}...`);
        
        if (reply.length < 2) {
            throw new Error('回复内容过短，可能存在问题');
        }
    }

    // 测试多轮对话
    async testMultiTurnChat() {
        const requestData = {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '我的名字是张三' },
                { role: 'assistant', content: '你好张三，很高兴认识你！' },
                { role: 'user', content: '你还记得我的名字吗？' }
            ]
        };

        const response = await axios.post(`${this.baseUrl}/v1/chat/completions`, requestData);
        
        if (response.status !== 200) {
            throw new Error(`期望状态码 200，得到 ${response.status}`);
        }
        
        const reply = response.data.choices[0].message.content;
        console.log(`   多轮回复: ${reply.substring(0, 50)}...`);
    }

    // 测试错误处理
    async testErrorHandling() {
        try {
            await axios.post(`${this.baseUrl}/v1/chat/completions`, {
                model: 'dots-llm',
                messages: [] // 空消息数组，应该返回错误
            });
            throw new Error('应该返回错误，但没有');
        } catch (error) {
            if (error.response && error.response.status === 400) {
                console.log(`   正确返回 400 错误`);
            } else {
                throw new Error(`期望 400 错误，得到 ${error.response?.status || error.message}`);
            }
        }
    }

    // 测试会话管理
    async testSessionManagement() {
        const response = await axios.get(`${this.baseUrl}/v1/sessions`);
        
        if (response.status !== 200) {
            throw new Error(`期望状态码 200，得到 ${response.status}`);
        }
        
        console.log(`   总会话数: ${response.data.totalSessions}`);
    }

    // 测试并发请求
    async testConcurrentRequests() {
        const promises = [];
        const concurrency = 3;
        
        for (let i = 0; i < concurrency; i++) {
            const promise = axios.post(`${this.baseUrl}/v1/chat/completions`, {
                model: 'dots-llm',
                messages: [
                    { role: 'user', content: `并发测试请求 ${i + 1}，请简单回复` }
                ]
            });
            promises.push(promise);
        }
        
        const responses = await Promise.all(promises);
        
        for (let i = 0; i < responses.length; i++) {
            if (responses[i].status !== 200) {
                throw new Error(`并发请求 ${i + 1} 失败: ${responses[i].status}`);
            }
        }
        
        console.log(`   ${concurrency} 个并发请求全部成功`);
    }

    // 运行所有测试
    async runAllTests() {
        console.log('🚀 开始测试 Dots Proxy Server...\n');
        console.log(`测试目标: ${this.baseUrl}`);
        
        await this.runTest('健康检查', () => this.testHealthCheck());
        await this.runTest('模型列表', () => this.testModelsList());
        await this.runTest('基本聊天', () => this.testBasicChat());
        await this.runTest('多轮对话', () => this.testMultiTurnChat());
        await this.runTest('错误处理', () => this.testErrorHandling());
        await this.runTest('会话管理', () => this.testSessionManagement());
        await this.runTest('并发请求', () => this.testConcurrentRequests());
        
        this.printSummary();
    }

    // 打印测试总结
    printSummary() {
        console.log('\n' + '='.repeat(60));
        console.log('📊 测试总结');
        console.log('='.repeat(60));
        
        const passed = this.testResults.filter(r => r.status === 'PASS').length;
        const failed = this.testResults.filter(r => r.status === 'FAIL').length;
        const total = this.testResults.length;
        
        console.log(`总测试数: ${total}`);
        console.log(`通过: ${passed}`);
        console.log(`失败: ${failed}`);
        
        if (failed > 0) {
            console.log('\n❌ 失败的测试:');
            this.testResults
                .filter(r => r.status === 'FAIL')
                .forEach(r => console.log(`   - ${r.name}: ${r.error}`));
        }
        
        const avgDuration = this.testResults.reduce((sum, r) => sum + r.duration, 0) / total;
        console.log(`\n平均响应时间: ${Math.round(avgDuration)}ms`);
        
        if (failed === 0) {
            console.log('\n🎉 所有测试通过！');
        } else {
            console.log(`\n💥 ${failed} 个测试失败`);
            process.exit(1);
        }
    }
}

// 主函数
async function main() {
    const baseUrl = process.argv[2] || 'http://localhost:3000';
    const tester = new DotsProxyTester(baseUrl);
    
    try {
        await tester.runAllTests();
    } catch (error) {
        console.error('\n❌ 测试运行失败:', error.message);
        process.exit(1);
    }
}

// 如果直接运行此文件，执行测试
if (require.main === module) {
    main();
}

module.exports = DotsProxyTester;