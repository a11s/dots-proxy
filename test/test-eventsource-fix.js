// 测试不同的 EventSource 导入方式
console.log('测试 EventSource 导入方式...\n');

try {
    // 方式 1: 直接导入
    const eventsource = require('eventsource');
    console.log('导入的对象:', Object.keys(eventsource));
    console.log('typeof eventsource:', typeof eventsource);
    
    // 尝试不同的访问方式
    if (eventsource.EventSource) {
        console.log('✓ 找到 eventsource.EventSource');
        const EventSource = eventsource.EventSource;
        const es = new EventSource('https://example.com/test');
        console.log('✓ 使用 eventsource.EventSource 创建实例成功');
        es.close();
    } else if (eventsource.default) {
        console.log('✓ 找到 eventsource.default');
        const EventSource = eventsource.default;
        const es = new EventSource('https://example.com/test');
        console.log('✓ 使用 eventsource.default 创建实例成功');
        es.close();
    } else if (typeof eventsource === 'function') {
        console.log('✓ eventsource 本身是构造函数');
        const es = new eventsource('https://example.com/test');
        console.log('✓ 直接使用 eventsource 创建实例成功');
        es.close();
    } else {
        console.log('✗ 无法找到正确的 EventSource 构造函数');
    }
    
} catch (error) {
    console.error('✗ 错误:', error.message);
    console.error('  堆栈:', error.stack);
}