import { LogStore } from './log-store.mjs';
import { captureSnapshot, captureLocation, isErrorValue, readField, rejectionStack } from './capture-budget.mjs';

import { openShareReport } from './share-report.mjs';
import { shareContext } from './share-context.mjs';
import { formatLogItem, populateRuleList, setToastContent } from './safe-display.mjs';
import { findLogMatch, readingView } from './log-reading.mjs';
import { addSceneTools, addSettingsButton, registerViewerKeybinding, updateFloatingLock } from './ui-entries.mjs';

class ErrorCollector {
    constructor() {
        this.store = new LogStore();
        this.ignoreRules = new Set();
        this.compiledRules = new Map();
        // Store originals
        this.originalConsoleError = console.error;
        this.originalConsoleWarn = console.warn;
        this.originalConsoleInfo = console.info;
        this._lastToast = 0;
        this.pendingConsoleErrors = new WeakMap();
        this._init();
    }

    get logs() { return this.store.logs; }

    _init() {
        for (const [method, level] of [['error', 'error'], ['warn', 'warning'], ['info', 'info']]) {
            const original = console[method];
            console[method] = (...args) => {
                const result = original.apply(console, args);
                // Hooks.onError writes this same Error to console immediately before emitting its hook.
                if (args.length === 1 && isErrorValue(args[0])) {
                    const error = args[0];
                    const pending = {level, paired: false};
                    this.pendingConsoleErrors.set(error, pending);
                    queueMicrotask(() => {
                        if (this.pendingConsoleErrors.get(error) === pending) this.pendingConsoleErrors.delete(error);
                        if (!pending.paired) this.safeCapture('console', args, level);
                    });
                } else this.safeCapture('console', args, level);
                return result;
            };
        }

        Hooks.on('error', (location, error) => {
            const pending = this.pendingConsoleErrors.get(error);
            if (pending) {
                pending.paired = true;
                this.pendingConsoleErrors.delete(error);
            }
            this.safeCapture('foundry', [error], pending?.level ?? 'error', location);
        });

        // Hook uncaught exceptions
        window.addEventListener('error', (event) => {
            this.safeCapture('uncaught', {
                message: readField(event, 'message'),
                source: readField(event, 'filename'),
                lineno: readField(event, 'lineno'),
                colno: readField(event, 'colno'),
                stack: readField(readField(event, 'error'), 'stack') ?? null
            }, 'error');
        });

        // Hook unhandled promise rejections
        window.addEventListener('unhandledrejection', (event) => {
            const reason = readField(event, 'reason');
            this.safeCapture('promise', {
                reason,
                stack: rejectionStack(reason)
            }, 'error');
        });
        
        console.log("Error-Log | Collector Initialized");
    }

    safeCapture(...args) {
        if (this._capturing) return;
        this._capturing = true;
        try { return this.capture(...args); }
        catch (error) {
            if (!this._captureFailed) this.originalConsoleWarn.call(console, 'Error Log | 日志采集失败，原始控制台输出不受影响', error);
            this._captureFailed = true;
        } finally { this._capturing = false; }
    }

    registerRule(rule) {
        if (typeof rule !== 'string' || !rule.length) return false;
        if (rule.startsWith('regex:')) {
            try { this.compiledRules.set(rule, new RegExp(rule.slice(6), 'i')); }
            catch { return false; }
        }
        this.ignoreRules.add(rule);
        return true;
    }

    loadIgnoreRules() {
        const saved = game.settings.get('Error-log', 'ignoreRules');
        this.ignoreRules.clear();
        this.compiledRules.clear();
        let invalid = !Array.isArray(saved);
        for (const rule of Array.isArray(saved) ? saved : []) if (!this.registerRule(rule)) invalid = true;
        if (invalid) this.originalConsoleWarn.call(console, 'Error Log | 已跳过无效的屏蔽规则');
    }

    saveIgnoreRules() {
        game.settings.set("Error-log", "ignoreRules", Array.from(this.ignoreRules));
    }

    addIgnoreRule(pattern) {
        if (!this.registerRule(pattern)) return;
        this.saveIgnoreRules();
        ui.notifications.info("已加入屏蔽列表");
        // Refresh UI
        if (this.viewer && this.viewer.rendered) this.viewer.render();
    }
    
    removeIgnoreRule(pattern) {
        if (this.ignoreRules.delete(pattern)) {
            this.compiledRules.delete(pattern);
            this.saveIgnoreRules();
            if (this.viewer && this.viewer.rendered) this.viewer.render();
            return true;
        }
        return false;
    }
    
    resetIgnored() {
        this.compiledRules.clear();
        this.ignoreRules.clear();
        this.saveIgnoreRules();
        ui.notifications.info("屏蔽列表已清空");
        if (this.viewer && this.viewer.rendered) this.viewer.render();
    }

    manageIgnoreRules() {
        const html = `
        <div class="filter-add-container">
            <button type="button" class="filter-mode-toggle" aria-pressed="false" title="使用正则表达式匹配">.*</button>
            <input type="text" class="filter-add-input" aria-label="屏蔽内容" placeholder="输入屏蔽内容" />
            <button type="button" class="filter-add-btn">添加</button>
        </div>
        <div class="filter-list"></div>`;

        new Dialog({
            title: "管理屏蔽规则",
            content: html,
            buttons: {
                close: { label: "关闭" }
            },
            render: (dlg) => {
                const container = dlg.find('.filter-list');
                const input = dlg.find('.filter-add-input');
                const modeBtn = dlg.find('.filter-mode-toggle');
                const addBtn = dlg.find('.filter-add-btn');
                
                let isRegexMode = false;

                const refreshList = () => {
                    populateRuleList(container[0], this.ignoreRules);
                };

                refreshList();

                // Mode Toggle Logic
                modeBtn.click(() => {
                    isRegexMode = !isRegexMode;
                    modeBtn.attr('aria-pressed', String(isRegexMode));
                    input.attr('placeholder', isRegexMode ? '输入正则表达式' : '输入屏蔽内容');
                });

                addBtn.click(() => {
                    const val = input.val().trim();
                    if (!val) {
                        ui.notifications.warn("请输入屏蔽内容");
                        return;
                    }
                    
                    const pattern = isRegexMode ? `regex:${val}` : val;
                    
                    if (isRegexMode) {
                        try { new RegExp(val); } 
                        catch(e) { 
                            ui.notifications.error("无效的正则表达式!"); 
                            return; 
                        }
                    }

                    this.addIgnoreRule(pattern);
                    refreshList();
                    input.val('');
                });

                input.keyup(ev => {
                    if (ev.key === "Enter" && !ev.originalEvent?.isComposing) addBtn.click();
                });
                
                container.on('click', '.filter-delete', (ev) => {
                    const btn = $(ev.currentTarget);
                    const rule = btn.attr('data-rule'); 
                    if (this.removeIgnoreRule(rule)) {
                        refreshList();
                        input.trigger('focus');
                    }
                });
            }
        }, { classes: ["error-log-window", "error-log-rules"], width: 550, height: "auto" }).render(true);
    }

    isIgnored(contentStr) {
        for (const rule of this.ignoreRules) {
            const regex = this.compiledRules.get(rule);
            if (regex ? regex.test(contentStr) : contentStr.includes(rule)) return true;
        }
        return false;
    }

    // Custom Toast Notification
    showToast(message) {
        // Debounce generic
        if (!message) message = "检测到新错误";
        
        // Remove existing toast
        const existing = document.getElementById("error-log-toast");
        if (existing) existing.remove();

        const toast = document.createElement("div");
        toast.id = "error-log-toast";
        setToastContent(toast, message);
        toast.setAttribute("role", "status");
        
        document.body.appendChild(toast);
        
        // Auto remove after 3s
        setTimeout(() => {
            if (toast.parentNode) toast.parentNode.removeChild(toast);
        }, 3000);
    }

    capture(type, content, level = 'error', location = '') {
        const processedContent = captureSnapshot(content);
        location = captureLocation(location);

        const contentStr = Array.isArray(processedContent) ? 
            processedContent.map(c => this._formatContentString(c)).join(" ") : 
            this._formatContentString(processedContent);
            
        // Limit check length for performance
        const checkStr = contentStr.substring(0, 500);

        if (this.isIgnored(checkStr)) return;

        // Use local time for display
        const now = new Date();
        const timeStr = now.toLocaleTimeString('zh-CN', { hour12: false }) + 
                       '.' + String(now.getMilliseconds()).padStart(3, '0');

        this.store.add({
            timestamp: timeStr,
            type: type,
            level: level,
            content: processedContent,
            location,
            rawText: checkStr
        }, now);

        if (level === 'error') {
            const nowTs = Date.now();
            if (!this._lastToast || (nowTs - this._lastToast > 2000)) {
                this.showToast();
                this._lastToast = nowTs;
            }
        }

        this.scheduleRefresh();
    }

    setLimit(value) {
        this.store.maxLogs = Math.min(10000, Math.max(100, Math.trunc(Number(value)) || 1000));
        this.store.trim();
        this.scheduleRefresh();
    }

    scheduleRefresh() {
        if (this._refreshTimer != null) return;
        this._refreshTimer = setTimeout(() => {
            this._refreshTimer = null;
            this.updateUI();
            if (this.viewer?.rendered && !this.viewer._composing) this.viewer.render();
        }, 200);
    }

    clearLogs(selection = null) {
        const chosen = selection === null ? this.logs : selection;
        const endsMarker = selection === null && this.store.marker;
        if (!chosen.length && !endsMarker) return;
        const scope = selection === null ? (endsMarker ? '全部日志并结束本次复现' : '全部日志') : '当前筛选结果';
        if (!window.confirm(`确定清除${scope}（${chosen.length} 条记录）？此操作不可撤销。`)) return;
        this.store.clear(selection);
        this.scheduleRefresh();
    }

    setViewer(viewer) {
        this.viewer = viewer;
    }

    updateUI() {
        const widget = document.getElementById("error-log-display");
        if (widget) {
            const count = this.store.groups.size;
            widget.querySelector('.log-counter').textContent = count ? (count > 99 ? '99+' : String(count)) : '';
            widget.setAttribute('aria-label', `打开错误日志，当前 ${count} 条记录`);
        }
    }

    getReport(logs = null) {
        const list = logs || this.logs;
        return JSON.stringify({
            foundry: game.version,
            system: game.system.id + " " + game.system.version,
            modules: Array.from(game.modules.entries()).map(([k, v]) => ({id: k, active: v.active, version: v.version})),
            logs: list
        }, null, 2);
    }

    getTxtReport(logs = null) {
        let txt = `Foundry VTT: ${game.version}\nSystem: ${game.system.id} ${game.system.version}\n\n`;
        const list = logs || this.logs;
        list.forEach(log => {
            const type = log.type.toUpperCase() + (log.location ? ` · ${log.location}` : "");
            const time = log.timestamp;
            let contentStr = '';
            
            if (Array.isArray(log.content)) {
                contentStr = log.content.map(c => this._formatContentString(c)).join(' ');
            } else {
                contentStr = this._formatContentString(log.content);
            }

            txt += `【${log.category}】${log.summary}\n`;
            txt += `级别：${log.level} · 出现 ${log.count} 次 · 首次 ${log.firstSeen} · 最近 ${log.lastSeen}\n`;
            if (log.sources.length) txt += `堆栈涉及：${log.sources.join('、')}\n`;
            txt += `[${time}] [${type}]\n${contentStr}\n----------------------------------------\n`;
        });
        return txt;
    }

    _formatContentString(item) {
        return formatLogItem(item);
    }

    exportToClipboard(logs = null) {
        return this.copyText(this.getReport(logs), '错误日志已复制到剪贴板！');
    }

    async copyText(text, successMessage) {
        // On a non-secure Foundry origin the clipboard API can be absent entirely.
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            ui.notifications.warn('无法复制，请检查安全连接和剪贴板权限；日志也可导出为文件。');
            return false;
        }
        ui.notifications.info(successMessage);
        return true;
    }

    exportToFile(format = "json", logs = null) {
        let content, filename;
        const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
        const list = logs || this.logs;
        const suffix = logs ? "-filtered" : "";
        
        if (format === "txt") {
            content = this.getTxtReport(list);
            filename = `error-log-${game.world.id}-${dateStr}${suffix}.txt`;
            saveDataToFile(content, "text/plain", filename);
        } else {
            content = this.getReport(list);
            filename = `error-log-${game.world.id}-${dateStr}${suffix}.json`;
            saveDataToFile(content, "text/json", filename);
        }
        ui.notifications.info(`已导出 ${list.length} 条日志`);
    }
}

class ErrorLogViewer extends Application {
    constructor(options) {
        super(options);
        this.activeTab = 'error'; 
        this.searchQuery = '';
        this.isRegexSearch = false;
        this._rowIds = new WeakMap();
        this._nextRowId = 0;
        this._expanded = new WeakSet();
        this._visibleRows = new Map();
    }

    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            id: "error-log-viewer",
            title: "错误日志查看器",
            template: "modules/Error-log/templates/log-viewer.html",
            width: 900,
            height: 600,
            resizable: true,
            scrollY: [".log-container"],
            classes: ["error-log-window"]
        });
    }

    getFilteredLogs(logs = errorCollector.logs) {
        const query = this.searchQuery;
        // Repeat occurrences update counts/times only. Keep a match offset per live
        // group for the current query, not a second serialized copy of its content.
        if (this._cachedQuery !== query || this._cachedRegex !== this.isRegexSearch) {
            this._cachedQuery = query;
            this._cachedRegex = this.isRegexSearch;
            this._matches = new WeakMap();
        }
        this.invalidSearch = false;
        let matcher;
        if (query) {
            try { matcher = new RegExp(this.isRegexSearch ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
            catch { this.invalidSearch = true; return []; }
        }
        return logs.filter(log => {
            if (log.level !== this.activeTab) return false;
            if (!query) return true;
            if (!this._matches.has(log)) {
                this._matches.set(log, findLogMatch(log, matcher));
            }
            return this._matches.get(log);
        });
    }

    getData() {
        const allLogs = errorCollector.logs;
        const marker = errorCollector.store.marker;
        const formatTime = time => new Date(time).toLocaleTimeString('zh-CN', {hour12: false});
        const counts = { error: 0, warning: 0, info: 0 };
        allLogs.forEach(l => { if (counts[l.level] !== undefined) counts[l.level]++; });

        const filteredLogs = this.getFilteredLogs(allLogs);

        // Store filtered logs activeTab context
        
        const displayLimit = 100;
        const displayLogs = filteredLogs.slice(-displayLimit).reverse();

        this._visibleRows.clear();
        for (const log of displayLogs) {
            if (!this._rowIds.has(log)) this._rowIds.set(log, String(++this._nextRowId));
            this._visibleRows.set(this._rowIds.get(log), new WeakRef(log));
        }
        return {
            logs: displayLogs.map(l => ({
                timestamp: l.timestamp.includes('T') ? l.timestamp.split('T')[1].replace('Z', '') : l.timestamp,
                type: l.type === 'console' ? 'Console' : (l.type === 'uncaught' ? 'Error' : l.type === 'foundry' ? 'Foundry' : 'Promise'),
                rawType: l.level,
                category: l.category,
                summary: l.summary,
                location: l.location,
                count: l.count, isMulti: l.count > 1, firstSeen: l.firstSeen, lastSeen: l.lastSeen,
                sources: l.sources.join('、'),
                sourceEvidence: l.sourceEvidence || [],
                evidence: l.evidence || {signal: null, confidence: 'none', basis: 'message'},
                ...readingView(l, this.searchQuery && this._matches.get(l)),
                rowId: this._rowIds.get(l), expanded: this._expanded.has(l),
                rawTextContent: l.rawText 
            })),
            reproductionTime: marker ? formatTime(marker.startedAt) : null,
            reproductionStoppedTime: marker?.stoppedAt ? formatTime(marker.stoppedAt) : null,
            invalidSearch: this.invalidSearch,
            evicted: errorCollector.store.evicted,
            counts: counts,
            totalCount: filteredLogs.length, 
            displayedCount: displayLogs.length,
            isLimited: filteredLogs.length > displayLimit,
            activeTab: this.activeTab,
            searchQuery: this.searchQuery,
            isRegexSearch: this.isRegexSearch, // Pass to template
            isErrorTab: this.activeTab === 'error',
            isWarningTab: this.activeTab === 'warning',
            isInfoTab: this.activeTab === 'info'
        };
    }
    
    // Application V1 replaces the DOM on every live update. Restore only focus that
    // was still inside this viewer at replacement time (never steal it from a dialog).
    _replaceHTML(element, html, options) {
        const active = document.activeElement;
        const root = element[0];
        const hadFocus = root?.querySelector('.error-log-layout')?.contains(active);
        const oldRow = hadFocus && active.closest('[data-row-id]');
        const result = super._replaceHTML(element, html, options);
        if (!hadFocus) return result;
        let next;
        if (active.name) next = root.querySelector(`[name="${CSS.escape(active.name)}"]`);
        else if (active.dataset.tab) next = root.querySelector(`[data-tab="${CSS.escape(active.dataset.tab)}"]`);
        else if (oldRow) {
            const row = root.querySelector(`[data-row-id="${CSS.escape(oldRow.dataset.rowId)}"]`);
            if (active.matches('.log-disclosure')) next = row?.querySelector('.log-disclosure');
            else if (active.matches('.ignore-btn')) next = row?.querySelector('.ignore-btn');
            else if (active.matches('.source-copy')) next = Array.from(row?.querySelectorAll('.source-copy') ?? []).find(el => el.textContent === active.textContent);
        }
        if (!next && active.name === 'stop-reproduction') next = root.querySelector('button[name="reproduction-report"]');
        next ??= root.querySelector('.log-container');
        next?.focus({preventScroll: true});
        if (active.name === 'search' && next?.type === 'search') next.setSelectionRange(active.selectionStart, active.selectionEnd);
        return result;
    }

    activateListeners(html) {
        super.activateListeners(html);
        
        // Export Helpers
        const getFilteredLogs = () => this.getFilteredLogs();

        // Mode Toggle
        html.find('button[name="toggle-search-mode"]').click(() => {
            this.isRegexSearch = !this.isRegexSearch;
            this.render();
        });

        html.find('button[name="start-reproduction"]').click(() => {
            if (errorCollector.store.marker && !window.confirm('替换本次复现？之前的日志仍会保留，但本次复现报告将被替换。')) return;
            errorCollector.store.startReproduction();
            this.render();
        });
        html.find('button[name="stop-reproduction"]').click(() => {
            if (errorCollector.store.stopReproduction()) this.render();
        });
        html.find('button[name="reproduction-report"]').click(() => {
            const run = errorCollector.store.reproductionSnapshot();
            if (run) openShareReport(shareContext(game, this, errorCollector, run));
        });

        html.find('button[name="share-report"]').click(() => {
            openShareReport(shareContext(game, this, errorCollector));
        });

        html.find('button[name="copy"]').click(() => {
            errorCollector.exportToClipboard(getFilteredLogs());
        });
        
        html.find('button[name="export-json"]').click(() => {
            errorCollector.exportToFile("json", getFilteredLogs());
        });
        
        html.find('button[name="export-txt"]').click(() => {
            errorCollector.exportToFile("txt", getFilteredLogs());
        });
        
        html.find('button[name="clear-filtered"]').click(() => errorCollector.clearLogs(getFilteredLogs()));
        html.find('button[name="clear"]').click(() => errorCollector.clearLogs());

        // Manage Filters
        html.find('button[name="manage-ignore"]').click(() => {
             errorCollector.manageIgnoreRules();
        });
        
        html.find('button[name="reset-ignore"]').click(() => {
            // Confirm dialog
            Dialog.confirm({
                title: "清空屏蔽列表",
                content: "<p>确定要清空所有屏蔽规则吗？</p>",
                yes: () => errorCollector.resetIgnored(),
                defaultYes: false
            });
        });

        html.find('.ignore-btn').click(ev => {
            const rawText = ev.currentTarget.dataset.text;
            if (rawText) {
                errorCollector.addIgnoreRule(rawText);
            }
        });

        html.find('.sidebar-item').click(ev => {
            const tab = ev.currentTarget.dataset.tab;
            if (tab && tab !== this.activeTab) {
                this.activeTab = tab;
                this.render();
            }
        });

        const searchInput = html.find('input[name="search"]');
        searchInput.on('compositionstart', () => { this._composing = true; });
        searchInput.on('compositionend', () => { this._composing = false; searchInput.trigger('input'); });
        searchInput.on('input', ev => {
            this.searchQuery = ev.target.value;
            clearTimeout(this._debounceTimer);
            if (!this._composing) this._debounceTimer = setTimeout(() => this.render(), 200);
        });

        html.find('.log-disclosure').click(ev => {
            const button = ev.currentTarget;
            const row = button.closest('[data-row-id]');
            const group = this._visibleRows.get(row.dataset.rowId)?.deref();
            if (!group) return;
            const expanded = !this._expanded.has(group);
            if (expanded) this._expanded.add(group); else this._expanded.delete(group);
            button.setAttribute('aria-expanded', String(expanded));
            button.textContent = `${expanded ? '收起' : '展开'}原文（${button.dataset.lines} 行）`;
            row.querySelector('.log-body').hidden = !expanded;
            const hint = row.querySelector('.log-match');
            if (hint) hint.hidden = expanded;
        });

        // Copy Source Path on Click
        html.find('.source-copy').click(ev => {
            const path = ev.currentTarget.innerText;
            errorCollector.copyText(path, '已复制源码位置');
        });
    }
}

console.log("Error-Log | Module Loaded");
const errorCollector = new ErrorCollector();
const logViewer = new ErrorLogViewer();
errorCollector.setViewer(logViewer);
const openViewer = () => logViewer.render(true);

Hooks.on('init', () => {
    registerViewerKeybinding(game, openViewer);
    game.settings.register("Error-log", "lockPosition", {
        name: "锁定图标位置",
        hint: "禁止拖动 Error Log 的悬浮按钮；锁定后仍可点击打开查看器。",
        scope: "client",
        config: true,
        type: Boolean,
        default: false,
        onChange: value => updateFloatingLock(document.getElementById('error-log-display'), value)
    });

    game.settings.register("Error-log", "iconPosition", {
        scope: "client",
        config: false,
        type: Object,
        default: { bottom: "10px", right: "330px" } 
    });
    
    game.settings.register("Error-log", "ignoreRules", {
        scope: "client",
        config: false,
        type: Array,
        default: [] 
    });
    
    game.settings.register('Error-log', 'maxLogs', {
        name: '最多保留的日志记录', hint: '达到上限时淘汰最旧的记录。', scope: 'client', config: true,
        type: Number, default: 1000, range: {min: 100, max: 10000, step: 100},
        onChange: value => errorCollector.setLimit(value)
    });
    errorCollector.setLimit(game.settings.get('Error-log', 'maxLogs'));
    errorCollector.loadIgnoreRules();
});

Hooks.on('ready', () => {
    if (document.getElementById("error-log-display")) return;

    const savedPos = game.settings.get("Error-log", "iconPosition");
    const isLocked = game.settings.get("Error-log", "lockPosition");

    const bugDiv = document.createElement('button');
    bugDiv.type = 'button';
    bugDiv.id = 'error-log-display';
    // Static, self-contained icons; no log data is parsed as markup.
    bugDiv.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M7 9l2.5 2.5L7 14m5 1h5"/></svg>'
        + '<span class="log-lock" aria-hidden="true"><i class="fas fa-lock"></i></span><span class="log-counter" aria-hidden="true"></span>';
    updateFloatingLock(bugDiv, isLocked);

    if (savedPos.top) bugDiv.style.top = savedPos.top;
    if (savedPos.left) bugDiv.style.left = savedPos.left;
    if (savedPos.bottom) bugDiv.style.bottom = savedPos.bottom;
    if (savedPos.right) bugDiv.style.right = savedPos.right;

    let isDragging = false;
    let hasMoved = false;
    let startX, startY, initialLeft, initialTop;

    function onMouseMove(e) {
        if (!isDragging) return;
        
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            hasMoved = true;
        }
        if (!hasMoved) return;

        bugDiv.style.bottom = 'auto';
        bugDiv.style.right = 'auto';
        bugDiv.style.top = `${initialTop + dy}px`;
        bugDiv.style.left = `${initialLeft + dx}px`;
    }

    async function onMouseUp(e) {
        if (!isDragging) return;
        isDragging = false;
        
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);

        if (hasMoved) {
            const newPos = {
                top: bugDiv.style.top,
                left: bugDiv.style.left
            };
            await game.settings.set("Error-log", "iconPosition", newPos);
        }
    }

    bugDiv.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        hasMoved = false;
        if (game.settings.get("Error-log", "lockPosition")) return;

        isDragging = true;
        
        startX = e.clientX;
        startY = e.clientY;
        
        const rect = bugDiv.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        
        e.preventDefault();
    });
    
    bugDiv.addEventListener('click', e => {
        if (!e.detail || !hasMoved) openViewer();
        hasMoved = false;
    });
    bugDiv.addEventListener('contextmenu', (e) => {
        if (isDragging) return;
        e.preventDefault();
        errorCollector.clearLogs();
    });

    document.body.appendChild(bugDiv);
    errorCollector.updateUI();
});

Hooks.on('getSceneControlButtons', controls => {
    addSceneTools(controls, game.user.isGM, openViewer, () => errorCollector.clearLogs());
});
Hooks.on('renderSettings', (_app, html) => addSettingsButton(html, openViewer));

window.ErrorLog = errorCollector;

