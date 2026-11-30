import test from 'node:test';
import assert from 'node:assert/strict';
import {LogStore} from '../scripts/log-store.mjs';
import {shareContext} from '../scripts/share-context.mjs';
import {shareReportText} from '../scripts/share-report.mjs';

const at = n => new Date(n);
const add = (store, content, n, level = 'error') => store.add({type: 'console', content, level, timestamp: at(n).toISOString()}, at(n));

test('复现报告统计标记后新增次数，不按时间戳/标签/搜索筛选；不改变累计记录', () => {
    const store = new LogStore();
    add(store, 'old only', 9); add(store, 'repeat', 5); add(store, 'repeat', 10);
    store.startReproduction(at(10));
    add(store, 'repeat', 10); add(store, 'repeat', 20); add(store, 'token=PRIVATE', 30, 'warning');
    const viewer = {getFilteredLogs() { throw Error('must not apply viewer filters'); }};
    const game = {version: '14', system: {}, modules: new Map()};
    const snapshot = shareContext(game, viewer, {store}, store.reproductionSnapshot());
    add(store, 'repeat', 40);
    const text = shareReportText(snapshot);
    const report = JSON.parse(text);
    assert.doesNotMatch(text, /old only|PRIVATE/);
    assert.deepEqual(report.scope, {kind:'reproduction', startedAt:at(10).toISOString(), lostCount:0});
    assert.deepEqual(report.summary.counts, {error:2, warning:1, info:0});
    assert.equal(report.summary.totalCount, 3); assert.equal(report.summary.groupCount, 2);
    const [repeat] = report.logs;
    assert.equal(repeat.count, 2); assert.equal(repeat.firstSeen, at(10).toISOString()); assert.equal(repeat.lastSeen, at(20).toISOString());
    assert.deepEqual(report.timeline.entries.map(({elapsedMs,summary,count}) => [elapsedMs,summary,count]), [[0,'repeat',2],[20,'[已脱敏]',1]]);
    assert.equal(store.logs.find(log=>log.content==='repeat').count, 5);
    store.startReproduction(at(50)); assert.deepEqual(store.reproductionSnapshot().logs, []);
    assert.equal(store.logs.length, 3);
});

test('淘汰/筛选清理后只保留丢失次数；同组重新出现不会复用旧增量；清空结束标记', () => {
    const store = new LogStore(); store.maxLogs = 2;
    add(store, 'A', 1); add(store, 'B', 2); store.startReproduction(at(3));
    add(store, 'A', 4); add(store, 'A', 5);
    const oldA = store.logs.at(-1);
    add(store, 'C', 6); add(store, 'D', 7); // evict B (no delta), then A (+2 lost)
    assert.equal(store.reproductionSnapshot().lostCount, 2);
    store.clear([store.logs[0]]); add(store, 'A', 8); store.clear([oldA]);
    const {logs,lostCount} = store.reproductionSnapshot();
    assert.equal(lostCount, 3);
    assert.deepEqual(logs.map(({content,count})=>[content,count]), [['D',1],['A',1]]);
    const report = JSON.parse(shareReportText({scope:{kind:'reproduction',startedAt:at(3).toISOString(),lostCount},logs}));
    assert.deepEqual(report.timeline.entries.map(e=>[e.summary,e.count,e.elapsedMs]), [['D',1,4],['A',1,5]]);
    assert.equal(report.scope.lostCount,3);
    store.startReproduction(at(9)); assert.equal(store.reproductionSnapshot().lostCount, 0);
    store.clear(null); assert.equal(store.reproductionSnapshot(), null); assert.equal(store.logs.length, 0);
});

test('手动停止冻结本次快照，后续日志与淘汰不改变导出的统计', () => {
    const store = new LogStore(); store.maxLogs = 2;
    assert.equal(store.stopReproduction(at(0)), false);
    store.startReproduction(at(1));
    add(store, 'evicted', 2); add(store, 'repeat', 3); add(store, 'warning', 4, 'warning');
    assert.equal(store.stopReproduction(at(5)), true);
    const frozen = store.reproductionSnapshot();
    assert.equal(store.stopReproduction(at(6)), false);
    add(store, 'repeat', 6); add(store, 'new', 7); store.clear([store.logs[0]]);
    assert.deepEqual(store.reproductionSnapshot(), frozen);
    const report = JSON.parse(shareReportText(shareContext({modules:new Map()}, {}, {store}, frozen)));
    assert.equal(report.scope.stoppedAt, at(5).toISOString());
    assert.equal(report.scope.lostCount, 1);
    assert.equal(report.summary.totalCount, 2);
    assert.equal(report.logs[0].lastSeen, at(3).toISOString());
    store.startReproduction(at(8));
    assert.deepEqual(store.reproductionSnapshot(), {startedAt:at(8).toISOString(), lostCount:0, logs:[]});
});

test('顺序卡只排列保留的异常；同毫秒跨过第三组仍标并列；无可靠时间则不猜', () => {
    const scope = {kind:'reproduction',startedAt:at(10).toISOString(),lostCount:3};
    const row = (content, ms, level='warning') => ({level,content,count:2,firstSeen:ms == null ? undefined : at(ms).toISOString()});
    const logs = [row('info',10,'info'),row('later',50),row('tie A',20),row('tie B',20),row('tie C',20),row('first',11),row('missing',null),row('clock skew',9)];
    const make = (logs, s=scope) => JSON.parse(shareReportText({scope:s,logs}));
    const report = make(logs);
    assert.deepEqual(report.timeline.entries.map(e=>[e.summary,e.elapsedMs,e.sameTimeGroups]), [['first',1,1],['tie A',10,3],['tie B',10,3]]);
    assert.equal(report.timeline.unplacedGroups,2); assert.equal(report.scope.lostCount,3);
    assert.equal(make(logs, {}).timeline,undefined);
    assert.deepEqual(make([]).timeline.entries,[]);
    assert.equal(make([row('first',10)],{kind:'reproduction'}).timeline.entries[0].elapsedMs,null);
});

test('查看器点击标记 → 重做 → 预览并下载对应 JSON', async t => {
    const clicks = new Map(), nodes = [];
    const global = (key, value) => {
        const saved = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, {value, configurable:true, writable:true});
        t.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key]);
    };
    class Element {
        constructor(tag) { this.tag = tag; this.handlers = {}; nodes.push(this); }
        append() {} replaceChildren(...children) { this.children = children; } setAttribute() {} showModal() {}
        addEventListener(name, cb) { this.handlers[name] = cb; }
        click() { this.handlers.click?.(); }
    }
    global('Application', class {activateListeners() {} render() {}});
    global('window', {addEventListener() {}, confirm:()=>false});
    global('Hooks', {on() {}});
    global('document', {createElement:tag=>new Element(tag), createTextNode:s=>s, body:new Element('body')});
    global('game', {version:'14', system:{}, modules:new Map()});
    global('console', {log() {}, error() {}, warn() {}, info() {}});
    global('setTimeout', ()=>0);
    let blob;
    t.mock.method(URL, 'createObjectURL', b => { blob = b; return 'blob:local'; });
    await import('../scripts/main.js');
    const {viewer, store} = window.ErrorLog;
    viewer.activateListeners({find: key => ({click: cb=>clicks.set(key, cb), on() {}})});
    const click = name => clicks.get(`button[name="${name}"]`)();
    add(store, 'issue', 1); click('start-reproduction');
    add(store, 'issue', Date.parse(store.marker.startedAt) + 2);
    click('start-reproduction'); // confirmation declined: keep original delta
    viewer.searchQuery = 'no-match'; viewer.activeTab = 'warning';
    click('reproduction-report');
    const preview = nodes.find(n=>n.tag==='textarea');
    assert.equal(JSON.parse(preview.value).logs[0].count, 1);
    assert.ok(nodes.some(n => n.tag === 'li' && n.textContent.includes('+2 ms') && n.textContent.includes('issue')));
    assert.ok(nodes.some(n => n.tag === 'p' && n.textContent.includes('不代表因果关系')));
    add(store, 'later', 3); nodes.find(n=>n.tag==='button').click();
    assert.equal(await blob.text(), preview.value);
    assert.equal(nodes.at(-1).download, 'error-log-reproduction.json');
});
