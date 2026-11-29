import test from 'node:test';
import assert from 'node:assert/strict';
import {collectEnvironment, reportEnvironment, REPORT_VERSION} from '../scripts/report-environment.mjs';
import {shareContext} from '../scripts/share-context.mjs';
import {shareReportText} from '../scripts/share-report.mjs';

test('只根据 UA 识别浏览器和操作系统名称，不采集型号、完整 UA 或硬件', () => {
    const cases = [
        ['Mozilla/5.0 (Windows NT 10.0; PRIVATE) Chrome/131.3.4.5 Safari/537.36 Edg/131.77', 'Edge', 'Windows'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.1 Safari/605.1', 'Safari', 'macOS'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_2_1 like Mac OS X) FxiOS/120.1 Safari/605.1', 'Firefox', 'iOS'],
        ['Mozilla/5.0 (Linux; Android 13; PRIVATE) Chrome/120.1.2.3', 'Chrome/Chromium', 'Android'],
        ['Mozilla/5.0 (X11; Linux x86_64) Chrome/124.1.2.3 Electron/31.0.1', 'Electron', 'Linux']
    ];
    for (const [userAgent, browser, operatingSystem] of cases) {
        const reads = [];
        const navigator = new Proxy({userAgent}, {get(obj, key) { reads.push(key); return obj[key]; }});
        const snapshot = collectEnvironment({}, navigator);
        assert.deepEqual(snapshot.client, {browser, operatingSystem});
        const env = reportEnvironment({...snapshot, client:{...snapshot.client, operatingSystemVersion:"10.0"}});
        assert.deepEqual(env.client, {browser, operatingSystem});
        assert.deepEqual(reads, ['userAgent']);
        assert.equal(env.environmentConfidence.client.browser, 'inferred');
        assert.deepEqual(env.environmentConfidence.client, {browser:'inferred', operatingSystem:'inferred'});
        assert.doesNotMatch(JSON.stringify(env), /PRIVATE|x86_64|Mozilla|131\.3\.4\.5|Intel/);
    }
});

test('不猜构建，不将未知或损坏环境值写入报告', () => {
    const env = reportEnvironment(collectEnvironment({version: '14.370', system: {id: 'https://PRIVATE'}}, {get userAgent(){throw Error('blocked');}}));
    assert.equal(env.foundryBuild, 'unknown'); assert.equal(env.system.id, 'unknown');
    assert.deepEqual(env.client, {browser:'unknown', operatingSystem:'unknown'});
    assert.equal(env.environmentConfidence.foundryBuild, 'unknown');
    const text = shareReportText({foundry: {foo:'PRIVATE'}, client: {browser:'PRIVATE', operatingSystem:'PRIVATE', hardware:'PRIVATE'}, modules:[], logs:[]});
    assert.doesNotMatch(text, /PRIVATE|hardware/);
});

test('分享与复现均输出相同的版本、可用构建、系统和范围受限的客户端环境', () => {
    const game = {release: {version:'14.370',build:370},system:{id:'dnd5e',version:'5.2.3'},modules:new Map()};
    const viewer = {getFilteredLogs:()=>[], activeTab:'error'};
    for (const run of [null, {logs:[], startedAt:'2026-01-01T12:00:00Z', lostCount:0}]) {
        const report = JSON.parse(shareReportText(shareContext(game, viewer, {store:{groups:new Map()}}, run)));
        assert.equal(report.version, REPORT_VERSION); assert.equal(report.foundry, '14.370'); assert.equal(report.foundryBuild, 370);
        assert.deepEqual(report.system, {id:'dnd5e',version:'5.2.3'}); assert.equal(report.environmentConfidence.foundryBuild, 'reported');
        assert.ok(report.client.browser); assert.ok(report.client.operatingSystem);
    }
});
