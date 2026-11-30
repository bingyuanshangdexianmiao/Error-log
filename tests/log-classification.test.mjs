import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyLog} from '../scripts/log-classification.mjs';
import {LogStore} from '../scripts/log-store.mjs';

const from = content => classifyLog({content});
test('按消息迹象预分类，具体线索优先于通用异常，不从堆栈文件猜测', () => {
    for (const [content, category] of [
        [{reason: {message:'Failed to fetch', stack:'TypeError: Failed to fetch\n at run'}}, '网络请求'],
        [['Permission denied'], '权限'], ['Failed to load resource', '资源加载'],
        [['This method is deprecated'], '兼容性'], [{message:'oops',stack:'ReferenceError: oops\n at fn'}, '脚本异常'],
        [{message:'ok',stack:'at permission denied (modules/random)'}, '未分类']
    ]) assert.equal(from(content).category, category);
    assert.equal(from({reason:{message:'失效\n at fn'}}).summary, '失效');
    assert.deepEqual(from('Failed to fetch'), {category:'网络请求', summary:'Failed to fetch', evidence:{signal:'Failed to fetch', confidence:'high', basis:'message'}});
});

test('分类证据只引用有限消息文本，不把任意堆栈名字当作分类依据', () => {
    const result = from({message:'ok', stack:'Permission denied in modules/fake/main.js'});
    assert.equal(result.category, '未分类');
    assert.equal(result.evidence.confidence, 'none');
});

test('可信来源路径才生成模组/系统/Foundry 标签，并保留可解释证据', () => {
    const store = new LogStore();
    store.add({level:'error', type:'console', content:[{stack:'at fn (https://host/modules/demo/main.js:2:3)\nat core (https://host/scripts/foundry.mjs:4:5)'}]}, new Date(0));
    const group = store.logs[0];
    assert.deepEqual(group.sources, ['模组:demo', 'Foundry 核心']);
    assert.deepEqual(group.sourceEvidence.map(item => item.label), ['模组:demo', 'Foundry 核心']);
    store.add({level:'error', type:'console', content:[{message:'modules/fake is mentioned', stack:'at fn (https://host/assets/app.js:2:3)'}]}, new Date(1));
    assert.deepEqual(store.logs[1].sources, []);
});

test('只取有限参数和文本前缀，避免遍历大对象，摘要不拆分代理对', () => {
    const inputs = Array(8).fill('');
    Object.defineProperty(inputs, 6, {get(){assert.fail('超出参数上限');}});
    assert.equal(from(inputs).category, '未分类');
    const obj = new Proxy({message:'ok'}, {ownKeys(){assert.fail('不应枚举对象');}});
    assert.equal(from(obj).summary,'ok');
    const {category,summary} = from('x'.repeat(118) + '😀'.repeat(5000) + 'Permission denied');
    assert.equal(category,'未分类'); assert.ok(summary.length <= 120 && summary.endsWith('…'));
    assert.doesNotMatch(summary, /[\uD800-\uDBFF]…$/);
    const chunks = [...new Array(4).fill(' '.repeat(256)), 'Permission denied'];
    assert.equal(from(chunks).category,'未分类');
});

test('派生字段只在新组入库时写入，原文、累计次数及复现快照不变', () => {
    const store = new LogStore(), now = new Date(0);
    const make = () => ({level:'error',type:'console',content:['TypeError: demo\n完整第二行'],timestamp:'12:00'});
    const a=make(), b=make(); store.add(a, now); store.startReproduction(now); store.add(b, now);
    assert.equal(a.count,2); assert.equal(a.summary,'TypeError: demo'); assert.equal(a.category,'脚本异常');
    assert.equal(a.content[0], 'TypeError: demo\n完整第二行'); assert.equal(b.category,undefined);
    assert.equal(store.reproductionSnapshot().logs[0].summary,a.summary);
});

test('查看器可按分类搜索，摘要与已采集原文分别交给转义模板', async t => {
    function set(key,value) {
        const old = Object.getOwnPropertyDescriptor(globalThis,key);
        Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
        t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
    }
    set('window',{addEventListener(){}}); set('Hooks',{on(){}}); set('Application',class{});
    set('console',{error(){},warn(){},info(){},log(){}});
    await import('../scripts/main.js');
    const {store,viewer} = window.ErrorLog;
    store.add({level:'error',type:'console',content:['Failed to fetch <demo>\n原始第二行'],timestamp:'12:00'},new Date(0));
    viewer.searchQuery='网络请求'; assert.equal(viewer.getFilteredLogs().length,1);
    viewer.searchQuery='网络.*求'; viewer.isRegexSearch=true;
    const data=viewer.getData(); assert.equal(data.logs[0].summary,'Failed to fetch <demo>');
    assert.equal(data.logs[0].parts.map(p=>p.text).join(''),'Failed to fetch <demo>\n原始第二行');
    const template=readFileSync(new URL('../templates/log-viewer.html',import.meta.url),'utf8');
    assert.match(template,/\{\{this\.category\}\}/); assert.match(template,/\{\{this\.summary\}\}/);
    assert.doesNotMatch(template,/\{\{\{|\{\{&/);
});
