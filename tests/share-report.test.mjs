import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareReportText, openShareReport } from '../scripts/share-report.mjs';

const env = {
    foundry: '14.370', system: { id: 'test', version: '3' },
    generatedAt: '2026-01-01T00:00:00.000Z',
    scope: { activeTab: 'error', isRegexSearch: false, searchQuery: 'PRIVATE' },
    summary: { counts: { error: 1 }, totalCount: 1, groupCount: 1 }, retainedGroups: 7, evicted: 2, retentionLimit: 1000,
    modules: [{ id: 'enabled', active: true, version: '1' }, { id: 'disabled', active: false, version: '2' }],
    logs: [{ timestamp: '12:00', type: 'console', level: 'error', count: 5, firstSeen: '12:00', lastSeen: '12:02', source: { id: 'demo' }, rawText: 'PRIVATE', content: [{
        message: 'failed to render', stack: 'Error: failed to render\n    at render (file:///Users/PRIVATE/a.js:4:8)',
        data: [{ url: 'https://PRIVATE', api_key: 'PRIVATE', Authorization: 'PRIVATE', filename: 'PRIVATE' }],
        extras: ['D:\\Users\\PRIVATE dir\\a', '/home/PRIVATE/.env', '\\\\PRIVATE\\share', 'https://PRIVATE:pw@example.com/a?t=PRIVATE#PRIVATE', 'http%3A%2F%2FPRIVATE', 'token=PRIVATE', '{"nested":{"accessToken":"PRIVATE"}}'],
        nested: { 'https://PRIVATE': 'ok' }
    }] }]
};

test('默认仅启用模组，不含堆栈、原始副本或私密字段；保留聚合信息', () => {
    const original = JSON.stringify(env);
    const text = shareReportText(env);
    assert.doesNotMatch(text, /PRIVATE|disabled|stack|rawText/i);
    const report = JSON.parse(text);
    const { logs: [l], modules } = report;
    assert.equal(report.version, 1);
    assert.equal(report.generatedAt, env.generatedAt);
    assert.equal(report.scope.hasSearchQuery, true);
    assert.equal(report.scope.searchQuery, undefined);
    assert.deepEqual(report.summary, { counts: { error: 1 }, totalCount: 1, groupCount: 1, retainedGroups: 7, evicted: 2, retentionLimit: 1000, timeRange: { firstSeen: '12:00', lastSeen: '12:02' } });
    assert.deepEqual(modules.map(m => m.id), ['enabled']);
    assert.deepEqual([l.count, l.firstSeen, l.lastSeen, l.source.id], [5, '12:00', '12:02', 'demo']);
    assert.equal(l.content[0].message, 'failed to render');
    assert.equal(JSON.stringify(env), original);
});

test('阅读索引按当前报告的发生次数排序；摘要从已脱敏内容生成', () => {
    const logs = [
        {type:'console',level:'error',content:[{message:'Failed to fetch', stack:'    at PRIVATE (anonymous)'}], count:3, summary:'PRIVATE'},
        {type:'console',level:'error',content:[{message:'Failed to fetch', token:'PRIVATE'}], count:2},
        {type:'console',level:'info',content:['ordinary notice'], count:1}
    ];
    const text = shareReportText({...env, logs});
    assert.doesNotMatch(text, /PRIVATE/);
    const {categories, logs:clean} = JSON.parse(text);
    assert.equal(categories[0].occurrences, 5);
    assert.equal(categories[0].groupCount, 2);
    assert.equal(categories[0].category, clean[0].category);
    assert.match(clean[0].summary, /Failed to fetch/);
    assert.equal(clean[0].content[0].message, 'Failed to fetch');
});

test('缺少时间字段时省略时间区间', () => {
    const report = JSON.parse(shareReportText({ ...env, logs: [{ content: 'only content' }] }));
    assert.equal(Object.hasOwn(report.summary, 'timeRange'), false);
});

test('勾选堆栈和未启用模组，不会恢复敏感信息', () => {
    const text = shareReportText(env, { includeStack: true, includeInactive: true });
    assert.doesNotMatch(text, /PRIVATE/);
    const report = JSON.parse(text);
    assert.equal(report.modules.length, 2);
    assert.match(report.logs[0].content[0].stack, /:4:8$/);
});

test('未脱敏须明确授权，不扩大堆栈、环境、模组或日志范围；复现摘要使用同一策略', () => {
    const startedAt = env.generatedAt;
    const json = '{ "token": "SECRET" }';
    const content = {message:'visit http://192.0.2.1/help', token:'SECRET', nested:json, traceText:'hello\r\n    at PRIVATE (anonymous)', stack:'PRIVATE'};
    const snapshot = {...env, scope:{kind:'reproduction', startedAt,lostCount:0}, logs:[{content, rawText:'NEVER_EXPORT',firstSeen:startedAt, count:1,level:'error'}]};
    for(const option of [false, undefined, 'true', 1]) assert.doesNotMatch(shareReportText(snapshot,{allowUnredacted:option}), /192\.0\.2\.1|PRIVATE|SECRET|NEVER_EXPORT/);
    const options = {allowUnredacted:true, includeClient:false};
    const report = JSON.parse(shareReportText(snapshot, options));
    assert.equal(report.logValues, 'unredacted');
    assert.deepEqual(report.modules.map(m=>m.id), ['enabled']); assert.equal(report.client,undefined);
    assert.deepEqual(report.logs[0].content,{message:content.message,token:'SECRET',nested:json,traceText:'hello'});
    assert.equal(report.logs[0].rawText,undefined);
    assert.match(report.timeline.entries[0].summary,/192\.0\.2\.1/);
    const withStack = JSON.parse(shareReportText(snapshot,{...options,includeStack:true}));
    assert.deepEqual(withStack.logs[0].content, content);
});

test('自由文本内堆栈、循环引用及特殊字段名安全处理', () => {
    const item = JSON.parse('{"__proto__":{"pwd":"PRIVATE"}}');
    item.self = item;
    item.message = 'example\n    at PRIVATE (anonymous)';
    const text = shareReportText({ ...env, logs: [{ content: item }] });
    assert.doesNotMatch(text, /PRIVATE/);
    assert.equal(JSON.parse(text).logs[0].content.message, 'example');
});

test('下载使用屏幕所示 JSON；勾选项更新预览后再下载', async t => {
    const nodes = [];
    class Element {
        constructor(tag) { this.tag = tag; this.style = {}; this.handlers = {}; nodes.push(this); }
        append() {} setAttribute() {} showModal() {}
        addEventListener(name, cb) { this.handlers[name] = cb; }
        click() { this.handlers.click?.(); }
    }
    t.mock.method(globalThis.URL, 'revokeObjectURL', () => {});
    let result;
    t.mock.method(globalThis.URL, 'createObjectURL', blob => { result = blob; return 'blob:local'; });
    t.mock.method(globalThis, 'setTimeout', cb => cb());
    globalThis.document = { createElement: tag => new Element(tag), createTextNode: s => s, body: new Element('body') };
    t.after(() => { delete globalThis.document; });
    openShareReport(env);
    const preview = nodes.find(n => n.tag === 'textarea');
    const download = nodes.find(n => n.tag === 'button');
    const [inactive, , , raw] = nodes.filter(n => n.type === 'checkbox');
    const warning = nodes.find(n => n.tag === 'p' && n.textContent?.includes('真实 IP'));
    assert.equal(raw.checked,false); assert.equal(warning.hidden,true);
    raw.checked = true; raw.handlers.change();
    assert.equal(warning.hidden,false); assert.match(preview.value,/PRIVATE/);
    download.click(); assert.equal(await result.text(), preview.value);
    raw.checked = false; raw.handlers.change();
    assert.equal(warning.hidden,true); assert.doesNotMatch(preview.value,/PRIVATE/);
    download.click();
    assert.equal(await result.text(), preview.value);
    inactive.checked = true;
    inactive.handlers.change();
    assert.match(preview.value, /disabled/);
    const client = nodes.filter(n => n.type === 'checkbox')[2];
    assert.equal(client.checked, true);
    client.checked = false;
    client.handlers.change();
    const withoutClient = JSON.parse(preview.value);
    assert.equal(withoutClient.client, undefined);
    assert.equal(withoutClient.environmentConfidence.client, undefined);
    assert.equal(withoutClient.foundry, env.foundry);
    download.click();
    assert.equal(await result.text(), preview.value);
    assert.equal(nodes.at(-1).download, 'error-log-share.json');
});
