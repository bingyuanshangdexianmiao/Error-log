// Local, heuristic labels, not fault attribution. Input is a captured (or scrubbed)
// record. Never stringify/enumerate objects or scan complete strings for hints.
const ARG_LIMIT = 6, SLICE = 256, TEXT_LIMIT = 1024, SUMMARY_LIMIT = 120;
// Ordered from concrete loading/request failures to broad runtime symptoms. A
// message may contain several hints; the first rule is the reported label.
const rules = [
    ['资源加载', /failed to (?:load|resolve) (?:resource|module|texture)|loading (?:chunk|module).*failed|cannot find module|module not found|资源加载失败|找不到模块/i],
    ['网络请求', /\b(?:failed to fetch|fetch failed|networkerror|network error|ERR_CONNECTION_\w+|ECONNREFUSED|HTTP\s+[45]\d\d)\b|网络错误|网络请求失败/i],
    ['权限', /\b(?:permission denied|access denied|not authorized|unauthorized|forbidden|EACCES|NotAllowedError)\b|权限不足|没有权限|无权访问/i],
    ['兼容性', /\b(?:deprecat(?:ed|ion)|incompatible|compatibility warning)\b|已弃用|不兼容/i],
    ['脚本异常', /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|EvalError|URIError)\b|is not (?:defined|a function)|cannot read propert(?:y|ies)/i]
];

function messageExcerpt(record) {
    const lines = [];
    let remaining = TEXT_LIMIT, clipped = false;
    function add(text) {
        if (!remaining || typeof text !== 'string' || !text) return;
        const sample = text.slice(0, Math.min(SLICE, remaining));
        remaining -= sample.length;
        const line = sample.trimStart().split(/[\r\n\u2028\u2029]/, 1)[0].replace(/\s+/g, ' ').trim();
        if (line) {
            lines.push(line);
            if (sample.length < text.length && !/[\r\n\u2028\u2029]/.test(sample)) clipped = true;
        }
    }
    function inspect(item, depth = 0) {
        if (item === null || ['number', 'boolean'].includes(typeof item)) return add(String(item));
        if (typeof item !== 'object') return add(item);
        const name = typeof item.stack === 'string' && item.stack.slice(0, 32).match(/^([A-Za-z]*Error)\s*:/)?.[1];
        if (name && !(typeof item.message === 'string' && item.message.startsWith(name))) add(name);
        add(item.message);
        if (!depth && item.reason != null) inspect(item.reason, 1);
    }
    const content = record.content;
    if (Array.isArray(content)) {
        for (let i = 0; i < Math.min(ARG_LIMIT, content.length) && remaining; i++) inspect(content[i]);
    } else inspect(content);
    return {text: lines.join(' '), lines, clipped};
}

export function classifyLog(record) {
    const {text, lines, clipped} = messageExcerpt(record);
    const match = rules.find(([, regex]) => regex.test(text));
    const category = match?.[0] ?? '未分类';
    const summary = [...new Set(lines)].join(' · ') || '无可提取的消息文本';
    let clippedSummary = summary;
    if (clippedSummary.length > SUMMARY_LIMIT || clipped) clippedSummary = clippedSummary.slice(0, SUMMARY_LIMIT - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
    const signal = match?.[1].exec(text)?.[0]?.slice(0, 64) ?? null;
    const evidence = {signal, confidence: signal ? 'high' : 'none', basis: 'message'};
    return {category, summary: clippedSummary, evidence};
}
