import {classifyLog} from './log-classification.mjs';

// Map insertion order tracks the last occurrence; its oldest group is evicted first.
export class LogStore {
    groups = new Map();
    keys = new WeakMap();
    evicted = 0;
    maxLogs = 1000;
    get logs() { return Array.from(this.groups.values()); }

    marker = null;

    startReproduction(now = new Date()) {
        this.marker = {startedAt: now.toISOString(), changes: new WeakMap(), lostCount: 0};
    }

    stopReproduction(now = new Date()) {
        if (!this.marker || this.marker.stoppedAt) return false;
        const snapshot = this.reproductionSnapshot();
        this.marker = {...snapshot, stoppedAt: now.toISOString()};
        return true;
    }

    reproductionSnapshot() {
        if (!this.marker) return null;
        const {startedAt, stoppedAt, changes, lostCount} = this.marker;
        if (stoppedAt) return {startedAt, stoppedAt, lostCount, logs: this.marker.logs.map(log => ({...log}))};
        const logs = [];
        for (const group of this.groups.values()) {
            const delta = changes.get(group);
            if (delta) logs.push({...group, count: delta.count, firstSeen: delta.firstSeen});
        }
        return {startedAt, lostCount, logs};
    }

    add(record, now) {
        const key = JSON.stringify([record.level, record.type, record.location, record.content]);
        const existing = this.groups.get(key);
        if (existing) {
            existing.count++;
            existing.lastSeen = now.toISOString();
            existing.timestamp = record.timestamp;
            this.groups.delete(key);
            this.groups.set(key, existing);
        } else {
            const derived = classifyLog(record);
            const sourceInfo = stackSources(record.content);
            Object.assign(record, derived, {count: 1, firstSeen: now.toISOString(), lastSeen: now.toISOString(), sources: sourceInfo.labels, sourceEvidence: sourceInfo.evidence});
            this.keys.set(record, key);
            this.groups.set(key, record);
        }
        if (this.marker?.changes) {
            const group = existing || record;
            const delta = this.marker.changes.get(group);
            if (delta) delta.count++;
            else this.marker.changes.set(group, {count: 1, firstSeen: group.lastSeen});
        }
        if (!existing) this.trim();
    }

    removeGroup(group) {
        const key = this.keys.get(group);
        if (this.groups.get(key) !== group) return;
        if (this.marker?.changes) {
            this.marker.lostCount += this.marker.changes.get(group)?.count ?? 0;
            this.marker.changes.delete(group);
        }
        this.groups.delete(key);
        this.keys.delete(group);
    }

    trim() {
        while (this.groups.size > this.maxLogs) {
            this.removeGroup(this.groups.values().next().value);
            this.evicted++;
        }
    }

    clear(selection) {
        if (selection === null) {
            this.groups.clear();
            this.keys = new WeakMap();
            this.marker = null;
            this.evicted = 0;
            return;
        }
        for (const log of selection) this.removeGroup(log);
    }
}

// Recognize terminal V8 / Firefox frame locations, not stack headings or
// arbitrary mentions. A matching location is a clue, never fault attribution.
function framePath(line) {
    return /^\s*at\s+(?:[^()]+\()?((?:https?:\/\/|\/?(?:modules|systems|scripts)\/)[^\s()]+?):\d+(?::\d+)?\)?\s*$/.exec(line)?.[1]
        ?? /^\s*[^@\s]*@((?:https?:\/\/|\/?(?:modules|systems|scripts)\/)[^\s()]+?):\d+(?::\d+)?\s*$/.exec(line)?.[1];
}

function foundryPath(value) {
    if (!value || /[\s\\]/.test(value) || value.startsWith('//')) return '';
    const location = globalThis.location ?? globalThis.window?.location;
    const origin = location?.origin;
    let path;
    try {
        const url = new URL(value, origin || 'http://foundry.invalid/');
        if (url.username || url.password || !/^https?:$/.test(url.protocol)) return '';
        if (origin && url.origin !== origin) return '';
        path = url.pathname;
    } catch { return ''; }
    const prefix = location?.pathname?.match(/^(.*)\/(?:game|setup|join|stream)\/?$/)?.[1];
    if (prefix && path.startsWith(`${prefix}/`)) path = path.slice(prefix.length);
    return path;
}

function stackSources(content) {
    const seen = new Map();
    function mark(value, field) {
        const path = foundryPath(value);
        const pkg = /^\/(modules|systems)\/([A-Za-z0-9_-][A-Za-z0-9._-]*)\/.+\.(?:m?js|cjs)$/i.exec(path);
        const core = /^\/(?:scripts\/)?foundry\.(?:m?js)$/i.exec(path);
        if (!pkg && !core) return;
        const label = core ? 'Foundry 核心' : `${pkg[1].toLowerCase() === 'modules' ? '模组' : '系统'}:${pkg[2]}`;
        if (!seen.has(label)) seen.set(label, {label, field, signal: core ? core[0] : `/${pkg[1]}/${pkg[2]}/`});
    }
    function inspect(item, depth = 0) {
        if (!item || typeof item !== 'object') return;
        if (typeof item.source === 'string' && item.source.length <= 4096) mark(item.source, 'source');
        if (typeof item.stack === 'string') {
            const stack = item.stack.length > 4096 ? item.stack.slice(0, 4096).replace(/[^\n]*$/, '') : item.stack;
            for (const line of stack.split(/\r?\n/, 32)) mark(framePath(line), 'stack');
        }
        if (!depth) inspect(item.reason, 1);
    }
    const items = Array.isArray(content) ? content.slice(0, 32) : [content];
    for (const item of items) inspect(item);
    return {labels: [...seen.keys()], evidence: [...seen.values()]};
}
