import {collectEnvironment} from './report-environment.mjs';

// Project Foundry models to plain, minimal data BEFORE handing them to the preview.
// In particular, never clone a Game/System/Module instance or a raw search expression.
export function shareContext(game, viewer, collector, reproduction = null) {
    const store = collector.store;
    const logs = reproduction ? reproduction.logs : viewer.getFilteredLogs();
    const counts = {error: 0, warning: 0, info: 0};
    let totalCount = 0;
    for (const log of logs) {
        const occurrences = log.count ?? 1;
        totalCount += occurrences;
        if (Object.hasOwn(counts, log.level)) counts[log.level] += occurrences;
    }
    return {
        generatedAt: new Date().toISOString(),
        ...collectEnvironment(game),
        modules: Array.from(game.modules.values(), ({id, version, active}) => ({id, version, active})),
        logs,
        summary: {counts, totalCount, groupCount: logs.length},
        scope: reproduction ? {kind: 'reproduction', startedAt: reproduction.startedAt, ...(reproduction.stoppedAt ? {stoppedAt: reproduction.stoppedAt} : {}), lostCount: reproduction.lostCount} : {activeTab: viewer.activeTab, hasSearchQuery: Boolean(viewer.searchQuery), isRegexSearch: viewer.isRegexSearch},
        retainedGroups: store.groups.size,
        evicted: store.evicted,
        retentionLimit: store.maxLogs
    };
}
