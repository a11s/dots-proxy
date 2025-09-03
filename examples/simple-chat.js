const axios = require('axios');

// 简单的聊天示例
async function simpleChatExample() {
    const baseUrl = 'http://localhost:3000';
    
    console.log('🤖 简单聊天示例');
    console.log('================\n');
    
    try {
        // 发送消息
        console.log('发送消息: 你好');
        const response = await axios.post(`${baseUrl}/v1/chat/completions`, {
            model: 'dots-llm',
            messages: [
                { role: 'user', content: '你好' }
            ]
        });
        
        const reply = response.data.choices[0].message.content;
        console.log('AI 回复:', reply);
        console.log('\n✅ 测试成功!');
        
    } catch (error) {
        console.error('❌ 错误:', error.response?.data || error.message);
    }
}

// 多轮对话示例
async function multiTurnChatExample() {
    const baseUrl = 'http://localhost:3000';
    
    console.log('\n🔄 多轮对话示例');
    console.log('================\n');
    
    const conversation = [
        { role: 'user', content: '我的名字是小明' }
    ];
    
    try {
        // 第一轮
        console.log('用户: 我的名字是小明');
        let response = await axios.post(`${baseUrl}/v1/chat/completions`, {
            model: 'dots-llm',
            messages: conversation
        });
        
        let reply = response.data.choices[0].message.content;
        console.log('AI:', reply);
        
        // 添加到对话历史
        conversation.push({ role: 'assistant', content: reply });
        conversation.push({ role: 'user', content: '你还记得我的名字吗？' });
        
        // 第二轮
        console.log('\n用户: 你还记得我的名字吗？');
        response = await axios.post(`${baseUrl}/v1/chat/completions`, {
            model: 'dots-llm',
            messages: conversation
        });
        
        reply = response.data.choices[0].message.content;
        console.log('AI:', reply);
        
        console.log('\n✅ 多轮对话测试成功!');
        
    } catch (error) {
        console.error('❌ 错误:', error.response?.data || error.message);
    }
}

// 主函数
async function main() {
    console.log('🚀 Dots Proxy 使用示例\n');
    
    // 检查服务器是否运行
    try {
        const response = await axios.get('http://localhost:3000/health');
        console.log(`✅ 服务器状态: ${response.data.status}\n`);
    } catch (error) {
        console.error('❌ 无法连接到服务器，请确保服务器正在运行 (npm start)');
        process.exit(1);
    }
    
    await simpleChatExample();
    await multiTurnChatExample();
    
    console.log('\n🎉 所有示例运行完成!');
}

// 运行示例
if (require.main === module) {
    main().catch(console.error);
}

module.exports = { simpleChatExample, multiTurnChatExample };