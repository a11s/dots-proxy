const axios = require('axios');

async function testStreaming() {
    console.log('🌊 测试流式传输功能\n');
    
    const baseUrl = 'http://localhost:3000';
    
    try {
        console.log('发送流式请求...');
        
        const response = await axios.post(`${baseUrl}/v1/chat/completions`, {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '请用流式方式回复这条消息' }
            ],
            stream: true
        }, {
            responseType: 'stream'
        });

        console.log('开始接收流式数据:\n');
        
        let receivedData = '';
        
        response.data.on('data', (chunk) => {
            const chunkStr = chunk.toString();
            const lines = chunkStr.split('\n');
            
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const data = line.slice(6).trim();
                    
                    if (data === '[DONE]') {
                        console.log('\n✅ 流式传输完成!');
                        return;
                    }
                    
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.choices && parsed.choices[0].delta && parsed.choices[0].delta.content) {
                            const content = parsed.choices[0].delta.content;
                            process.stdout.write(content);
                            receivedData += content;
                        }
                    } catch (parseError) {
                        // 忽略解析错误
                    }
                }
            }
        });

        response.data.on('end', () => {
            console.log(`\n\n📊 总共接收了 ${receivedData.length} 个字符`);
            console.log('🎉 流式测试成功!');
        });

        response.data.on('error', (error) => {
            console.error('❌ 流式传输错误:', error.message);
        });

    } catch (error) {
        console.error('❌ 测试失败:', error.message);
    }
}

// 普通响应测试对比
async function testRegular() {
    console.log('\n📄 测试普通响应（对比）\n');
    
    const baseUrl = 'http://localhost:3000';
    
    try {
        const startTime = Date.now();
        
        const response = await axios.post(`${baseUrl}/v1/chat/completions`, {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '请用普通方式回复这条消息' }
            ],
            stream: false  // 明确指定非流式
        });
        
        const duration = Date.now() - startTime;
        console.log('普通响应:', response.data.choices[0].message.content);
        console.log(`✅ 普通响应完成 (${duration}ms)`);
        
    } catch (error) {
        console.error('❌ 普通响应测试失败:', error.message);
    }
}

async function main() {
    console.log('🧪 流式传输测试套件\n');
    
    // 检查服务器状态
    try {
        const healthResponse = await axios.get('http://localhost:3000/health');
        console.log(`✅ 服务器状态: ${healthResponse.data.status}\n`);
    } catch (error) {
        console.error('❌ 无法连接到服务器，请确保服务器正在运行');
        process.exit(1);
    }
    
    await testRegular();
    await new Promise(resolve => setTimeout(resolve, 1000)); // 等待1秒
    await testStreaming();
}

if (require.main === module) {
    main().catch(console.error);
}

module.exports = { testStreaming, testRegular };