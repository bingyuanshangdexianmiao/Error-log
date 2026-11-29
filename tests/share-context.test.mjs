import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shareContext} from '../scripts/share-context.mjs';
import {shareReportText} from '../scripts/share-report.mjs';

test('查看器只交付筛选命中的组和统计，不复制世界、搜索词或整个 Foundry 模型', () => {
    const logs = [{type:'console',level:'warning',count:9,content:'missing sheet'}, {type:'foundry',level:'warning',count:2,content:'late render'}];
    const viewer = {activeTab:'warning',searchQuery:'PRIVATE',isRegexSearch:true,getFilteredLogs:()=>logs};
    const game = {version:'14.370',system:{id:'demo',version:'1',document:()=>{}},world:{id:'PRIVATE'},modules:new Map([['demo',{id:'demo',active:true,version:'2',author:'PRIVATE',method:()=>{}}]])};
    const snapshot = shareContext(game,viewer,{store:{groups:{size:18},evicted:4,maxLogs:100}});
    assert.doesNotThrow(()=>structuredClone(snapshot));
    const report = JSON.parse(shareReportText(snapshot));
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
    assert.deepEqual(report.scope,{activeTab:'warning',hasSearchQuery:true,isRegexSearch:true});
    assert.equal(report.summary.counts.warning,11); assert.equal(report.summary.groupCount,2); assert.equal(report.summary.totalCount,11);
    assert.equal(report.summary.retentionLimit,100); assert.equal(report.summary.evicted,4);
});
