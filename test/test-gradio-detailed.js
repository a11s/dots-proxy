const GradioClient = require('../src/gradio-client');

async function testDetailedResponse() {
    console.log('========================================');
    console.log('测试 Gradio 详细响应');
    console.log('========================================\n');
    
    const client = new GradioClient('https://rednote-hilab-dots-demo.hf.space');
    
    try {
        // 初始化客户端
        console.log('步骤 1: 初始化客户端...');
        await client.initialize();
        console.log('✓ 客户端初始化成功\n');
        
        // 测试普通 predict 方法
        console.log('步骤 2: 测试 predict 方法');
        console.log('----------------------------------------');
        const message = '你好，请介绍一下你自己';
        console.log('发送消息:', message);
        
        try {
            const result = await client.sendMessage(message);
            console.log('\n完整响应对象:');
            console.log(JSON.stringify(result, null, 2));
        } catch (error) {
            console.error('predict 方法失败:', error.message);
        }
        
        // 等待一下
        await new Promise(resolve => setTimeout(resolve, 2000));
        
        // 测试流式响应
        console.log('\n步骤 3: 测试流式响应方法');
        console.log('----------------------------------------');
        const message2 = '今天天气怎么样？';
        console.log('发送消息:', message2);
        
        try {
            let chunks = [];
            const result = await client.sendMessageWithStream(message2, (chunk) => {
                console.log('收到数据块:', typeof chunk === 'object' ? JSON.stringify(chunk) : chunk);
                chunks.push(chunk);
            });
            
            console.log('\n最终响应:');
            console.log(JSON.stringify(result, null, 2));
            
            console.log('\n所有数据块:');
            chunks.forEach((chunk, index) => {
                console.log(`  块 ${index + 1}:`, JSON.stringify(chunk));
            });
        } catch (error) {
            console.error('流式响应失败:', error.message);
        }
        
        // 测试直接访问 client 对象
        console.log('\n步骤 4: 检查客户端 API 信息');
        console.log('----------------------------------------');
        
        if (client.client) {
            // 检查客户端的 API 信息
            if (client.client.api_info) {
                console.log('API 信息:');
                console.log(JSON.stringify(client.client.api_info, null, 2));
            }
            
            // 检查可用的端点
            if (client.client.endpoints) {
                console.log('\n可用端点:');
                client.client.endpoints.forEach((endpoint, index) => {
                    console.log(`  ${index + 1}. ${endpoint}`);
                });
            }
            
            // 尝试获取配置
            if (client.client.config) {
                console.log('\n客户端配置:');
                console.log(JSON.stringify(client.client.config, null, 2));
            }
        }
        
        console.log('\n========================================');
        console.log('测试完成！');
        console.log('========================================');
        
    } catch (error) {
        console.error('\n✗ 测试失败:', error.message);
        if (error.stack) {
            console.error('错误堆栈:', error.stack);
        }
    } finally {
        // 关闭连接
        client.close();
    }
}

// 运行测试
console.log('开始详细测试 Gradio 客户端...\n');
testDetailedResponse().then(() => {
    console.log('\n所有测试完成！');
    process.exit(0);
}).catch(error => {
    console.error('测试运行失败:', error);
    process.exit(1);
});