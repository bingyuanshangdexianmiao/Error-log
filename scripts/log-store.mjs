// Map insertion order tracks the last occurrence; its oldest group is evicted first.
export class LogStore {
    groups = new Map();
    keys = new WeakMap();
    evicted = 0;
    maxLogs = 1000;
    get logs() { return Array.from(this.groups.values()); }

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
            Object.assign(record, {count: 1, firstSeen: now.toISOString(), lastSeen: now.toISOString(), sources: stackSources(record.content)});
            this.keys.set(record, key);
            this.groups.set(key, record);
            this.trim();
        }
    }

    trim() {
        while (this.groups.size > this.maxLogs) {
            this.groups.delete(this.groups.keys().next().value);
            this.evicted++;
        }
    }

    clear(selection) {
        if (selection === null) { this.groups.clear(); this.evicted = 0; return; }
        for (const log of selection) this.groups.delete(this.keys.get(log));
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
