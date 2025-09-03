async function exploreAPI() {
    console.log('========================================');
    console.log('探索 Gradio API 结构');
    console.log('========================================\n');
    
    try {
        // 动态导入 @gradio/client
        const { Client } = await import('@gradio/client');
        
        // 连接到服务器
        console.log('连接到服务器...');
        const app = await Client.connect('https://rednote-hilab-dots-demo.hf.space');
        console.log('✓ 连接成功\n');
        
        // 查看 API 信息
        console.log('API 视图信息:');
        console.log('----------------------------------------');
        const apiInfo = await app.view_api();
        
        // 打印所有端点
        console.log('\n可用的端点:');
        if (apiInfo && apiInfo.named_endpoints) {
            Object.keys(apiInfo.named_endpoints).forEach(endpoint => {
                console.log(`\n端点: ${endpoint}`);
                const info = apiInfo.named_endpoints[endpoint];
                console.log('  参数:', JSON.stringify(info.parameters, null, 2));
                console.log('  返回:', JSON.stringify(info.returns, null, 2));
            });
        }
        
        // 测试简单调用
        console.log('\n\n测试调用 /submit 端点:');
        console.log('----------------------------------------');
        
        try {
            // 尝试使用 predict 方法
            console.log('使用 predict 方法...');
            const result = await app.predict("/submit", {
                sender_value: "测试消息",
            });
            
            console.log('\npredict 结果:');
            console.log(JSON.stringify(result, null, 2));
        } catch (error) {
            console.error('predict 失败:', error.message);
        }
        
        // 尝试 submit 方法（用于流式响应）
        console.log('\n\n测试 submit 方法（流式）:');
        console.log('----------------------------------------');
        
        try {
            const submission = app.submit("/submit", {
                sender_value: "你好",
            });
            
            let allEvents = [];
            console.log('监听事件...');
            
            for await (const event of submission) {
                console.log('事件类型:', event.type);
                if (event.type === 'data') {
                    console.log('  数据:', JSON.stringify(event.data));
                    allEvents.push(event);
                }
                if (event.type === 'status') {
                    console.log('  状态:', event.stage);
                    if (event.stage === 'complete') {
                        break;
                    }
                }
                
                // 限制事件数量避免无限循环
                if (allEvents.length > 10) {
                    console.log('（达到事件限制，停止监听）');
                    break;
                }
            }
            
            console.log('\n收集到的所有数据事件:');
            allEvents.forEach((event, index) => {
                console.log(`事件 ${index + 1}:`, JSON.stringify(event.data));
            });
            
        } catch (error) {
            console.error('submit 失败:', error.message);
        }
        
        // 关闭连接
        console.log('\n关闭连接...');
        if (typeof app.close === 'function') {
            app.close();
        }
        
        console.log('\n========================================');
        console.log('探索完成！');
        console.log('========================================');
        
    } catch (error) {
        console.error('错误:', error.message);
        console.error('堆栈:', error.stack);
    }
}

// 运行探索
console.log('开始探索 Gradio API...\n');
exploreAPI().then(() => {
    console.log('\n探索结束');
    process.exit(0);
}).catch(error => {
    console.error('探索失败:', error);
    process.exit(1);
});