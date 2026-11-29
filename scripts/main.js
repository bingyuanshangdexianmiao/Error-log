
class ErrorCollector {
    constructor() {
        this.logs = [];
        this.maxLogs = 1000;
        this.evicted = 0;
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

    _init() {
        for (const [method, level] of [['error', 'error'], ['warn', 'warning'], ['info', 'info']]) {
            const original = console[method];
            console[method] = (...args) => {
                const result = original.apply(console, args);
                // Hooks.onError writes this same Error to console immediately before emitting its hook.
                if (args.length === 1 && args[0] instanceof Error) {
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
            this.safeCapture('foundry', [error], pending?.level ?? 'error', String(location));
        });

        // Hook uncaught exceptions
        window.addEventListener('error', (event) => {
            this.safeCapture('uncaught', {
                message: event.message,
                source: event.filename,
                lineno: event.lineno,
                colno: event.colno,
                stack: event.error ? event.error.stack : null
            }, 'error');
        });

        // Hook unhandled promise rejections
        window.addEventListener('unhandledrejection', (event) => {
            this.safeCapture('promise', {
                reason: event.reason,
                stack: event.reason ? event.reason.stack : null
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
        ui.notifications.info(`Error Log: "${pattern.substring(0, 30)}..." 已加入屏蔽列表`);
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
        const renderList = () => {
            if (this.ignoreRules.size === 0) {
                return '<div style="padding:10px;text-align:center;color:#888;" class="no-rules-msg">暂无屏蔽规则</div>';
            }
            let html = '';
            this.ignoreRules.forEach(rule => {
                const isRegex = rule.startsWith("regex:");
                const displayRule = isRegex ? rule.substring(6) : rule;
                const safeRule = displayRule.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
                const badge = isRegex ? '<span class="filter-type-badge">REGEX</span>' : '';
                
                // Ensure data-rule contains the FULL rule including prefix, properly escaped
                const fullRuleSafe = rule.replace(/"/g, '&quot;');
                
                html += `
                <div class="filter-item">
                    <span class="filter-text" title="${safeRule}">${badge}${safeRule}</span>
                    <span class="filter-delete" data-rule="${fullRuleSafe}"><i class="fas fa-trash"></i> 删除</span>
                </div>`;
            });
            return html;
        };

        const html = `
        <div class="filter-add-container">
            <button class="filter-mode-toggle" title="点击切换匹配模式">
                <span class="mode-text"><i class="fas fa-font"></i> 普通</span>
                <span class="mode-regex" style="display:none"><i class="fas fa-code"></i> 正则</span>
            </button>
            <input type="text" class="filter-add-input" placeholder="输入屏蔽内容..." />
            <button class="filter-add-btn" title="添加"><i class="fas fa-plus"></i></button>
        </div>
        <div class="filter-list">${renderList()}</div>`;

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
                   container.html(renderList());
                };

                // Mode Toggle Logic
                modeBtn.click(() => {
                    isRegexMode = !isRegexMode;
                    if (isRegexMode) {
                        modeBtn.addClass('active');
                        modeBtn.find('.mode-text').hide();
                        modeBtn.find('.mode-regex').show();
                        input.attr('placeholder', '输入正则表达式...');
                    } else {
                        modeBtn.removeClass('active');
                        modeBtn.find('.mode-text').show();
                        modeBtn.find('.mode-regex').hide();
                        input.attr('placeholder', '输入屏蔽内容...');
                    }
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
                    if (ev.key === "Enter") addBtn.click();
                });
                
                container.on('click', '.filter-delete', (ev) => {
                    const btn = $(ev.currentTarget);
                    const rule = btn.attr('data-rule'); 
                    if (this.removeIgnoreRule(rule)) {
                        refreshList();
                    }
                });
            }
        }, { classes: ["error-log-window"], width: 550, height: "auto" }).render(true);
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
        toast.innerHTML = `<i class="fas fa-exclamation-circle"></i> <span>${message}</span>`;
        toast.classList.add("fantasy-toast");
        
        document.body.appendChild(toast);
        
        // Auto remove after 3s
        setTimeout(() => {
            if (toast.parentNode) toast.parentNode.removeChild(toast);
        }, 3000);
    }

    capture(type, content, level = 'error', location = '') {
        let processedContent = content;
        
        if (Array.isArray(content)) {
            processedContent = content.map(arg => this._serializeArg(arg));
        } else {
            processedContent = this._serializeArg(content);
        }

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

        this.logs.push({
            timestamp: timeStr,
            type: type,
            level: level,
            content: processedContent,
            location,
            rawText: checkStr
        });

        if (level === 'error') {
            const nowTs = Date.now();
            if (!this._lastToast || (nowTs - this._lastToast > 2000)) {
                this.showToast();
                this._lastToast = nowTs;
            }
        }

        this.trimToLimit();
        this.scheduleRefresh();
    }

    trimToLimit() {
        const excess = this.logs.length - this.maxLogs;
        if (excess > 0) {
            this.logs.splice(0, excess);
            this.evicted += excess;
        }
    }

    setLimit(value) {
        this.maxLogs = Math.min(10000, Math.max(100, Math.trunc(Number(value)) || 1000));
        this.trimToLimit();
        this.scheduleRefresh();
    }

    scheduleRefresh() {
        if (this._refreshTimer != null) return;
        this._refreshTimer = setTimeout(() => {
            this._refreshTimer = null;
            this.updateUI();
            if (this.viewer?.rendered) this.viewer.render();
        }, 200);
    }

    clearLogs(selection = null) {
        const chosen = selection === null ? this.logs : selection;
        if (!chosen.length) return;
        const scope = selection === null ? '全部日志' : '当前筛选结果';
        if (!window.confirm(`确定清除${scope}（${chosen.length} 条记录）？此操作不可撤销。`)) return;
        const remove = new Set(chosen);
        this.logs = this.logs.filter(log => !remove.has(log));
        if (selection === null) this.evicted = 0;
        this.scheduleRefresh();
    }

    setViewer(viewer) {
        this.viewer = viewer;
    }

    _serializeArg(arg) {
        if (arg instanceof Error) {
            return {
                message: arg.message,
                stack: arg.stack,
                isError: true
            };
        }
        if (arg instanceof HTMLElement) {
            return `<${arg.tagName.toLowerCase()} class="${arg.className}" id="${arg.id}">...`;
        }
        try {
            if (typeof arg !== 'object' || arg === null) return arg;
            const seen = new WeakSet();
            return JSON.parse(JSON.stringify(arg, (key, value) => {
                if (typeof value === "object" && value !== null) {
                    if (seen.has(value)) return "[Circular]";
                    seen.add(value);
                }
                return value;
            }));
        } catch (e) {
            return String(arg); 
        }
    }

    updateUI() {
        const widget = document.getElementById("error-log-display");
        if (widget) {
            const count = this.logs.length;
            if (count > 0) {
                widget.style.color = "#ff4444";
                widget.style.borderColor = "#ff4444";
                widget.innerHTML = `<i class="fas fa-bug"></i> <span style="position:absolute; top:-6px; right:-6px; background:#ff4444; color:black; border-radius:50%; width:16px; height:16px; display:flex; align-items:center; justify-content:center; font-size:10px; font-weight:bold; box-shadow: 0 2px 5px rgba(0,0,0,0.5);">${count > 99 ? '99+' : count}</span>`;
            } else {
                widget.style.color = "#44ff44";
                widget.style.borderColor = "#444";
                widget.innerHTML = `<i class="fas fa-bug"></i>`;
            }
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

            txt += `[${time}] [${type}]\n${contentStr}\n----------------------------------------\n`;
        });
        return txt;
    }

    _formatContentString(item) {
        if (item && item.isError) {
             return `${item.message}\n${item.stack}`;
        }
        if (typeof item === 'object') {
             try { return JSON.stringify(item, null, 2); } catch { return String(item); }
        }
        return String(item);
    }

    _formatViewContent(content) {
        // For HTML display with highlighting
        let items = Array.isArray(content) ? content : [content];
        return items.map(item => {
            let text = "";
            if (item && item.isError) {
                text = `<span style="color:#ff6666; font-weight:bold">${item.message}</span>\n<span style="color:#888">${item.stack}</span>`;
            } else if (typeof item === 'object') {
                 // Prettify JSON
                 text = JSON.stringify(item, null, 2);
            } else {
                text = String(item);
            }
            
            // Highlight Source Files: e.g. foundry.js:123
            // Valid chars in path: alphanumeric, _, -, ., /, space (sometimes)
            // Exts: js, mjs, ts, css, html
            const sourceRegex = /((?:[\w\-. ]+\/)*[\w\-. ]+\.(?:js|mjs|ts|css|html|json):\d+(?::\d+)?)/gi;
            
            // Prevent replacing inside existing tags if possible, but our text is simple
            // We escape HTML first? No, item.message might have HTML or chars.
            // If text contains HTML tags (like from object dump), simple regex might break it. 
            // But usually raw string is safe.
            // Let's just apply safely.
            
            return text.replace(sourceRegex, '<span class="source-ref">$1</span>');
        }).join('\n'); 
    }

    exportToClipboard(logs = null) {
        const report = this.getReport(logs);
        navigator.clipboard.writeText(report).then(() => {
            ui.notifications.info("错误日志已复制到剪贴板！");
        }).catch(err => {
            ui.notifications.error("复制失败: " + err);
        });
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
        this.isRegexSearch = false; // Toggle state
    }

    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            id: "error-log-viewer",
            title: "错误日志查看器",
            template: "modules/Error-log/templates/log-viewer.html",
            width: 900,
            height: 600,
            resizable: true,
            classes: ["error-log-window"]
        });
    }

    getFilteredLogs() {
        return errorCollector.logs.filter(l => {
            if (l.level !== this.activeTab) return false;
            
            if (this.searchQuery) {
                const text = errorCollector._formatContentString(l.content);
                
                if (this.isRegexSearch) {
                    try {
                        // Regex search
                        const re = new RegExp(this.searchQuery, 'i');
                        if (!re.test(text)) return false;
                        // Also check raw object dumps if needed, but text covers most
                    } catch (e) {
                         // Validating regex on input is better, but here we just fail softly
                         // or treat as literal? Let's just return false (no match) for invalid Regex
                        return false;
                    }
                } else {
                    // Normal search
                    if (!text.toLowerCase().includes(this.searchQuery.toLowerCase())) return false;
                }
            }
            return true;
        });

    }

    getData() {
        const allLogs = errorCollector.logs;
        const counts = { error: 0, warning: 0, info: 0 };
        allLogs.forEach(l => { if (counts[l.level] !== undefined) counts[l.level]++; });

        const filteredLogs = this.getFilteredLogs();

        // Store filtered logs activeTab context
        
        const displayLimit = 100;
        const displayLogs = filteredLogs.slice(-displayLimit); 

        return {
            logs: displayLogs.map(l => ({
                timestamp: l.timestamp.includes('T') ? l.timestamp.split('T')[1].replace('Z', '') : l.timestamp,
                type: l.type === 'console' ? 'Console' : (l.type === 'uncaught' ? 'Error' : l.type === 'foundry' ? 'Foundry' : 'Promise'),
                rawType: l.level,
                location: l.location,
                text: errorCollector._formatViewContent(l.content),
                rawTextContent: l.rawText 
            })),
            evicted: errorCollector.evicted,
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
    
    refreshLogsIfActive(level) {
        if (this.rendered) {
            this.render();
        }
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
        if (this._focusedSearch) {
             const val = searchInput.val();
             searchInput.focus();
             searchInput[0].setSelectionRange(val.length, val.length);
             this._focusedSearch = false;
        }

        searchInput.on('input', ev => {
            this.searchQuery = ev.target.value;
            this._focusedSearch = true;
            if (this._debounceTimer) clearTimeout(this._debounceTimer);
            this._debounceTimer = setTimeout(() => this.render(), 200);
        });

        // Copy Source Path on Click
        html.find('.source-ref').click(ev => {
            const path = ev.currentTarget.innerText;
            navigator.clipboard.writeText(path).then(() => {
                ui.notifications.info(`已复制路径: ${path}`);
            });
        });
    }
}

console.log("Error-Log | Module Loaded");
const errorCollector = new ErrorCollector();
const logViewer = new ErrorLogViewer();
errorCollector.setViewer(logViewer);

Hooks.on('init', () => {
    game.settings.register("Error-log", "lockPosition", {
        name: "锁定图标位置",
        hint: "禁止拖动错误日志的悬浮图标。",
        scope: "client",
        config: true,
        type: Boolean,
        default: false,
        onChange: (value) => {
             const widget = document.getElementById("error-log-display");
             if(widget) widget.style.cursor = value ? "pointer" : "move";
        }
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

    const bugDiv = document.createElement('div');
    bugDiv.id = "error-log-display";
    
    Object.assign(bugDiv.style, {
        position: "fixed",
        width: "32px",
        height: "32px",
        background: "rgba(0, 0, 0, 0.8)",
        borderRadius: "4px",
        border: "1px solid #333",
        color: "#44ff44",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: isLocked ? "pointer" : "move",
        zIndex: "100",
        boxShadow: "0 0 5px rgba(0,0,0,0.5)",
        fontSize: "16px",
        userSelect: "none"
    });

    if (savedPos.top) bugDiv.style.top = savedPos.top;
    if (savedPos.left) bugDiv.style.left = savedPos.left;
    if (savedPos.bottom) bugDiv.style.bottom = savedPos.bottom;
    if (savedPos.right) bugDiv.style.right = savedPos.right;

    bugDiv.innerHTML = '<i class="fas fa-bug"></i>';
    bugDiv.title = "Drag to Move | Left-Click: Export | Right-Click: Clear";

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
        } else {
            logViewer.render(true);
        }
    }

    bugDiv.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (game.settings.get("Error-log", "lockPosition")) {
            logViewer.render(true);
            return;
        }

        isDragging = true;
        hasMoved = false;
        
        startX = e.clientX;
        startY = e.clientY;
        
        const rect = bugDiv.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        
        e.preventDefault();
    });
    
    bugDiv.addEventListener('contextmenu', (e) => {
        if (isDragging || hasMoved) return; 
        e.preventDefault();
        errorCollector.clearLogs();
    });

    document.body.appendChild(bugDiv);
    errorCollector.updateUI();
});

Hooks.on('getSceneControlButtons', (controls) => {
    controls.push({
        name: "error-log",
        title: "Error Log",
        icon: "fas fa-bug",
        visible: game.user.isGM,
        layer: "controls",
        tools: [
            {
                name: "export",
                title: "View/Export Error Log",
                icon: "fas fa-file-code",
                onClick: () => {
                    logViewer.render(true);
                },
                button: true
            },
            {
                name: "clear",
                title: "Clear Log",
                icon: "fas fa-trash",
                onClick: () => {
                    errorCollector.clearLogs();
                },
                button: true
            }
        ]
    });
});

Hooks.on('renderSettings', (app, html) => {
    const div = document.createElement("div");
    div.style.margin = "10px 0";
    
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = `<i class="fas fa-bug"></i> View Error Log`;
    button.onclick = () => {
        logViewer.render(true);
    };
    
    div.appendChild(button);

    const settingsList = html.find("#settings-game");
    
    if (settingsList.length > 0) {
        settingsList.prepend(div);
    } else {
        html.append(div);
    }
});

window.ErrorLog = errorCollector;

