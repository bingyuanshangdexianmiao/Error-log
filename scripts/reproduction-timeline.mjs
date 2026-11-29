// Derived only from the share report's redacted, post-marker groups. Repeated
// hits move a group in the store, so insertion order cannot establish chronology.
function instant(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return NaN;
    const ms = Date.parse(value);
    return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

export function reproductionTimeline({scope, logs}) {
    const start = instant(scope.startedAt);
    let unplacedGroups = 0;
    const candidates = [], ties = new Map();
    for (const log of logs) {
        if (log.level !== 'error' && log.level !== 'warning') continue;
        const ms = instant(log.firstSeen);
        if (!Number.isFinite(ms) || ms < start) { unplacedGroups++; continue; }
        candidates.push({log, ms});
        ties.set(ms, (ties.get(ms) ?? 0) + 1);
    }
    // Stable for a given report, but intentionally no claimed precedence for ties.
    candidates.sort((a, b) => a.ms - b.ms);
    const entries = candidates.slice(0, 3).map(({log, ms}) => ({
        firstSeen: log.firstSeen, elapsedMs: Number.isFinite(start) ? ms - start : null,
        level: log.level, summary: log.summary, count: log.count ?? null, sameTimeGroups: ties.get(ms)
    }));
    return {basis: 'firstSeen', unplacedGroups, entries};
}
