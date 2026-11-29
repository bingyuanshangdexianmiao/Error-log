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

    reproductionSnapshot() {
        if (!this.marker) return null;
        const {startedAt, changes, lostCount} = this.marker;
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
            Object.assign(record, classifyLog(record), {count: 1, firstSeen: now.toISOString(), lastSeen: now.toISOString(), sources: stackSources(record.content)});
            this.keys.set(record, key);
            this.groups.set(key, record);
        }
        if (this.marker) {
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
        if (this.marker) {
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

function stackSources(content) {
    const labels = new Set();
    for (const item of Array.isArray(content) ? content : [content]) {
        if (!item || typeof item !== 'object') continue;
        const paths = [item.stack, item.source].filter(v => typeof v === 'string').join('\n');
        for (const match of paths.matchAll(/(?:^|[\\/])(modules|systems)[\\/]([\w.-]+)[\\/]/g)) {
            labels.add(`${match[1] === 'modules' ? '模组' : '系统'}:${match[2]}`);
        }
        if (/[\\/]scripts[\\/]foundry\.(?:m?js)(?=[:?#\s)]|$)/m.test(paths)) labels.add('Foundry 核心');
    }
    return [...labels];
}
