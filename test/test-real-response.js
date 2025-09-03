const GradioClient = require('../src/gradio-client');

async function testRealResponse() {
    console.log('========================================');
    console.log('测试真实服务器响应');
    console.log('========================================\n');
    
    const client = new GradioClient('https://rednote-hilab-dots-demo.hf.space');
    
    try {
        // 初始化客户端
        console.log('步骤 1: 初始化客户端...');
        await client.initialize();
        console.log('✓ 客户端初始化成功\n');
        
        // 测试消息
        const testMessages = [
            '你好',
            '介绍一下你自己',
            '今天天气怎么样？'
        ];
        
        // 发送测试消息
        for (let i = 0; i < testMessages.length; i++) {
            const message = testMessages[i];
            console.log(`\n步骤 ${i + 2}: 发送消息 "${message}"`);
            console.log('----------------------------------------');
            
            const startTime = Date.now();
            
            try {
                const response = await client.sendMessage(message);
                const endTime = Date.now();
                const duration = ((endTime - startTime) / 1000).toFixed(2);
                
                console.log('✓ 收到响应:');
                console.log('  响应内容:', response);
                console.log('  响应时间:', `${duration} 秒`);
                console.log('  响应长度:', response.length, '字符');
                
            } catch (error) {
                console.error('✗ 发送消息失败:', error.message);
                if (error.response) {
                    console.error('  HTTP 状态码:', error.response.status);
                    console.error('  响应数据:', error.response.data);
                }
            }
            
            // 避免发送过快
            if (i < testMessages.length - 1) {
                console.log('\n等待 2 秒后发送下一条消息...');
                await new Promise(resolve => setTimeout(resolve, 2000));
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
        process.exit(1);
    }
}

// 运行测试
console.log('开始测试 Gradio 客户端真实响应功能...\n');
testRealResponse().then(() => {
    console.log('\n所有测试完成！');
    process.exit(0);
}).catch(error => {
    console.error('测试运行失败:', error);
    process.exit(1);
});