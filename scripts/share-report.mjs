import {REPORT_VERSION, reportEnvironment} from './report-environment.mjs';

// Standalone: no Foundry globals, network requests, storage, or clipboard writes.
import { classifyLog } from './log-classification.mjs';
import { reproductionTimeline } from './reproduction-timeline.mjs';
import { containsIpAddress } from './ip-redaction.mjs';
const OMIT = '[已脱敏]';
const secretKey = /password|passwd|pwd|token|secret|authorization|credential|cookie|session|apikey|accesskey|privatekey|bearer|email|username|userid|worldid|headers|querystring/i;
const locationKey = /path|url|uri$|href|filename|directory|hostname|address/i;
const stackKey = /stack|backtrace|traceback|^frames$/i;
// Deliberately redact the whole line, not just the apparent URL/path: spaces,
// fragments, credentials and unusual path separators make guessing its end unsafe.
const locationText = /[\\/]|\b(?:file|data|blob|mailto):|%(?:25)*(?:2f|5c)|\?[^\s#=]+=[^\s]*|\bwww\./i;
const secretText = /\b(?:bearer\s+|(?:password|passwd|pwd|[\w-]*token|[\w-]*secret|api[_-]?key|authorization|cookie|session(?:id)?)["']?\s*[:=])|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const frameText = /^\s*(?:at\s+|(?:[^\s@]*@)(?:\S+:\/\/|\/)|Traceback \(most recent call last\))/i;
const logFields = ['timestamp', 'type', 'level', 'rawType', 'content', 'parts', 'count', 'first', 'last', 'firstSeen', 'lastSeen', 'source', 'sources', 'location'];

function scrubString(value, includeStack) {
    const lines = value.split(/\r\n?|\n/);
    const clean = [];
    for (const line of lines) {
        if (!includeStack && frameText.test(line)) continue;
        if (locationText.test(line) || secretText.test(line) || containsIpAddress(line)) {
            const pos = includeStack && frameText.test(line) && line.match(/:(\d{1,8}):(\d{1,8})\)?\s*$/);
            clean.push(pos ? `    at ${OMIT}:${pos[1]}:${pos[2]}` : OMIT);
        } else clean.push(line);
    }
    return clean.join('\n');
}

function scrub(value, includeStack, depth = 0, seen = new WeakSet(), allowUnredacted = false) {
    if (typeof value === 'string') {
        if (allowUnredacted && includeStack) return value;
        // Structured data may itself have been logged as JSON text.
        if (depth < 12 && /^[\s]*[\[{]/.test(value)) {
            let decoded;
            try { decoded = JSON.parse(value); } catch { /* ordinary text */ }
            if (decoded && typeof decoded === 'object') {
                const clean = scrub(decoded, includeStack, depth + 1, seen, allowUnredacted);
                if (!allowUnredacted) return clean;
                // Keep JSON logged as text a string, even when stripping embedded stacks.
                return JSON.stringify(clean) === JSON.stringify(decoded) ? value : JSON.stringify(clean);
            }
        }
        if (allowUnredacted) {
            if (includeStack || !value.split(/\r\n?|\n/).some(line => frameText.test(line))) return value;
            return value.split(/\r\n?|\n/).filter(line => !frameText.test(line)).join('\n');
        }
        return scrubString(value, includeStack);
    }
    if (value === null || ['number', 'boolean'].includes(typeof value)) return value;
    if (typeof value !== 'object' || depth >= 12 || seen.has(value)) return '[已省略]';
    seen.add(value);
    try {
        if (Array.isArray(value)) return value.map(v => scrub(v, includeStack, depth + 1, seen, allowUnredacted));
        const result = Object.create(null);
        for (const [key, v] of Object.entries(value)) {
            const normal = key.replace(/[^a-z0-9]/gi, '');
            if ((!includeStack && stackKey.test(normal)) || (!allowUnredacted && /^raw(?:text|content)/i.test(normal))) continue;
            const safeKey = allowUnredacted ? key : scrubString(key, false);
            result[safeKey] = !allowUnredacted && (secretKey.test(normal) || locationKey.test(normal)) ? OMIT : scrub(v, includeStack, depth + 1, seen, allowUnredacted);
        }
        return result;
    } finally { seen.delete(value); }
}

function cloneSnapshot(snapshot) {
    if (typeof structuredClone === 'function') return structuredClone(snapshot);
    return JSON.parse(JSON.stringify(snapshot));
}

function snapshotMeta(snapshot) {
    const scope = snapshot.scope || {};
    const summary = snapshot.summary || {};
    const logs = Array.isArray(snapshot.logs) ? snapshot.logs : [];
    const first = logs.map(log => log.firstSeen).filter(value => typeof value === 'string' && value).sort()[0];
    const last = logs.map(log => log.lastSeen).filter(value => typeof value === 'string' && value).sort().at(-1);
    const timeRange = first && last ? { firstSeen: first, lastSeen: last } : undefined;
    const summaryData = {
        counts: summary.counts,
        totalCount: summary.totalCount,
        groupCount: summary.groupCount,
        retainedGroups: snapshot.retainedGroups ?? summary.retainedGroups,
        evicted: snapshot.evicted,
        retentionLimit: snapshot.retentionLimit
    };
    if (timeRange) summaryData.timeRange = timeRange;
    return {
        version: REPORT_VERSION,
        reportType: 'share',
        generatedAt: snapshot.generatedAt || new Date().toISOString(),
        scope: scope.kind === 'reproduction' ? {
            kind: 'reproduction', startedAt: scrub(scope.startedAt, false),
            ...(scope.stoppedAt ? {stoppedAt: scrub(scope.stoppedAt, false)} : {}), lostCount: scope.lostCount
        } : {
            activeTab: scrub(scope.activeTab, false),
            isRegexSearch: Boolean(scope.isRegexSearch),
            hasSearchQuery: Boolean(scope.hasSearchQuery ?? (typeof scope.searchQuery === 'string' && scope.searchQuery.length))
        },
        summary: scrub(summaryData, false)
    };
}

function buildShareReport(snapshot, { includeInactive = false, includeStack = false, includeClient = true, allowUnredacted = false } = {}) {
    const { modules = [], logs = [] } = snapshot;
    // Classify only what will be shared, never a locally cached headline.
    const disclose = allowUnredacted === true;
    const categories = new Map();
    const reportLogs = logs.map(log => {
        const fields = Object.fromEntries(logFields.filter(key => Object.hasOwn(log, key)).map(key => [key, log[key]]));
        const clean = scrub(fields, includeStack, 0, new WeakSet(), disclose);
        const {category, summary} = classifyLog(clean);
        const bucket = categories.get(category) ?? {category, groupCount: 0, occurrences: 0};
        bucket.groupCount++;
        bucket.occurrences += clean.count ?? 1;
        categories.set(category, bucket);
        return {category, summary, ...clean};
    });
    const report = {
        ...snapshotMeta(snapshot),
        logValues: disclose ? 'unredacted' : 'redacted',
        categories: [...categories.values()].sort((a,b) => b.occurrences - a.occurrences),
        ...reportEnvironment(snapshot),
        modules: modules.filter(m => includeInactive || m.active).map(({ id, version, active }) => scrub({ id, version, active }, false)),
        logs: reportLogs
    };
    if (report.scope.kind === 'reproduction') report.timeline = reproductionTimeline(report);
    if (!includeClient) {
        delete report.client;
        delete report.environmentConfidence.client;
    }
    return report;
}

export function shareReportText(snapshot, options) {
    return JSON.stringify(buildShareReport(snapshot, options), null, 2);
}

export function openShareReport(snapshot) {
    // Capture once so live LogStore mutations cannot change the preview while toggling options.
    const stableSnapshot = cloneSnapshot(snapshot);
    const el = (tag, text) => {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        return node;
    };
    const dialog = el('dialog');
    dialog.className = 'error-log-share';
    const reproduction = stableSnapshot.scope?.kind === 'reproduction';
    const title = reproduction ? '复现报告' : '分享诊断报告';
    dialog.setAttribute('aria-label', title);
    const options = el('div');
    options.className = 'share-options';
    const checkbox = (label) => {
        const field = el('label');
        const input = el('input');
        input.type = 'checkbox';
        field.append(input, document.createTextNode(label));
        options.append(field);
        return input;
    };
    dialog.append(el('h2', title));
    if (reproduction) {
        const {groupCount, totalCount} = stableSnapshot.summary;
        const {lostCount, stoppedAt} = stableSnapshot.scope;
        const range = stoppedAt ? '标记至停止（全部级别）' : '标记后全部级别';
        dialog.append(el('p', `${range}：保留 ${groupCount} 组，共新增 ${totalCount} 次。` +
            (lostCount ? `另有 ${lostCount} 次因清理或淘汰未计入。` : '')));
    }
    dialog.append(el('p', '仅本地生成。以下就是下载内容；请自行确认自由文本中没有私密信息。'), options);
    const inactive = checkbox('包含未启用模组');
    const stack = checkbox('包含堆栈（同样遵循脱敏选项）');
    const client = checkbox('包含浏览器和操作系统名称');
    client.checked = true;
    const raw = checkbox('允许此次报告包含未脱敏的日志值');
    raw.checked = false;
    const warning = el('p', '警告：此次预览和下载可能包含真实 IP、网址、路径、令牌或个人信息。请逐项检查，仅交给可信接收者。');
    warning.setAttribute('role', 'alert');
    dialog.append(warning);
    const preview = el('textarea');
    preview.readOnly = true;
    preview.setAttribute('aria-label', '将下载的 JSON 全文');
    preview.className = 'error-log-share-preview';
    const overview = el('p');
    const status = el('p');
    status.className = 'share-download-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    const setStatus = (message, failed = false) => {
        status.className = failed ? 'share-download-status is-error' : 'share-download-status';
        status.textContent = message;
    };
    const timelineCard = reproduction ? el('section') : null;
    if (timelineCard) dialog.append(timelineCard);
    const update = () => {
        setStatus('');
        warning.hidden = !raw.checked;
        const report = buildShareReport(stableSnapshot, { includeInactive: inactive.checked, includeStack: stack.checked, includeClient: client.checked, allowUnredacted: raw.checked });
        const leading = report.categories.slice(0, 3).map(c => `${c.category}（${c.groupCount} 组，${c.occurrences} 次）`);
        overview.textContent = leading.length ? `常见类别：${leading.join('；')}` : '本次报告范围内没有日志。';
        if (timelineCard) {
            const {entries, unplacedGroups} = report.timeline;
            const items = el('ul');
            for (const entry of entries) {
                const time = entry.elapsedMs === null ? entry.firstSeen : `+${entry.elapsedMs} ms`;
                const tie = entry.sameTimeGroups > 1 ? `（同毫秒共 ${entry.sameTimeGroups} 组，并列）` : '';
                items.append(el('li', `${time}${tie} · ${entry.level === 'error' ? '错误' : '警告'} · ${entry.summary} · 本次 ${entry.count ?? '未知'} 次`));
            }
            const details = [el('h3', '最早出现的错误或警告（最多 3 组）'),
                el('p', '仅按保留记录在本次复现中首次出现的时间排列，不代表因果关系。'),
                entries.length ? items : el('p', '没有可排列的错误或警告。')];
            if (unplacedGroups) details.push(el('p', `${unplacedGroups} 组首次时间缺失或不可靠，未参与排序。`));
            timelineCard.replaceChildren(...details);
        }
        preview.value = JSON.stringify(report, null, 2);
    };
    inactive.addEventListener('change', update);
    stack.addEventListener('change', update);
    client.addEventListener('change', update);
    raw.addEventListener('change', update);
    const download = el('button', '下载 JSON');
    download.type = 'button';
    download.className = 'share-primary';
    download.addEventListener('click', () => {
        let url;
        try {
            url = URL.createObjectURL(new Blob([preview.value], { type: 'application/json;charset=utf-8' }));
            const a = el('a');
            a.href = url;
            a.download = reproduction ? 'error-log-reproduction.json' : 'error-log-share.json';
            a.click();
            // A browser-managed download does not expose whether it was saved.
            setStatus('已请求浏览器下载 JSON，请查看浏览器的下载记录。');
        } catch {
            setStatus('无法发起 JSON 下载。请重试，或手动复制上方预览。', true);
        } finally {
            if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    });
    const close = el('button', '关闭');
    close.type = 'button';
    close.addEventListener('click', () => dialog.close());
    const actions = el('div');
    actions.className = 'share-actions';
    actions.append(download, close);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append(overview, preview, actions, status);
    update();
    document.body.append(dialog);
    dialog.showModal();
}
