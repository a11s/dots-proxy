// 测试 EventSource 导入
console.log('测试 EventSource 导入...\n');

try {
    const EventSource = require('eventsource');
    console.log('✓ EventSource 导入成功');
    console.log('  类型:', typeof EventSource);
    console.log('  是否为构造函数:', typeof EventSource === 'function');
    
    // 尝试创建实例
    const testUrl = 'https://example.com/test';
    const es = new EventSource(testUrl);
    console.log('✓ EventSource 实例创建成功');
    es.close();
    
} catch (error) {
    console.error('✗ 错误:', error.message);
    console.error('  堆栈:', error.stack);
}