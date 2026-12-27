import {
    Dialog,
    fetchSyncPost,
    getAllEditor,
    getAllTabs,
    openTab,
    Plugin,
    showMessage,
} from "siyuan";
import "./index.css";
import {
    dailyKey,
    dailyPathVariables,
    DocPathTemplateError,
    effectivePeriodKind,
    expandDocPathTemplate,
    expandPeriodTemplate,
    type ExpandedDocPath,
    isSundayKey,
    leafTitleOfHPath,
    normalizeDocPathTemplate,
    parentHPathOf,
    parseDateKey,
    type WeeklyStamp,
    type YearlyStamp,
    type PeriodKind,
    type PeriodStamps,
    periodPathVariables,
    periodTemplateVariables,
    periodStamps,
    weeklyPathForSunday,
} from "./period";

interface ApiResponse<T = unknown> {
    code: number;
    msg: string;
    data: T;
}

interface NotebookInfo {
    id: string;
    name: string;
    icon?: string;
    sort?: number;
    closed?: boolean;
}

interface DiaryBinding {
    id: string;
    notebookId: string;
    alias: string;
    enabled: boolean;
    /**
     * null/undefined: 跟随笔记本自己的思源日记设置。
     * "": 明确不使用模板（空白日记）。
     * 其他字符串: 本绑定指定的工作空间模板路径（以 / 开头）。
     */
    templatePath: string | null;
    /** 日记文档完整路径模板；空字符串表示沿用笔记本原生日记保存路径。 */
    dailyPath: string;
    /** 是否同时为这个日记本创建并打开周记。 */
    weeklyEnabled: boolean;
    /** 周记模板；空字符串表示创建空白周记。 */
    weeklyTemplatePath: string;
    /** 周记文档完整路径模板；空字符串表示沿用周日原生日记父目录 + 周标题。 */
    weeklyPath: string;
    /** 是否同时为这个日记本创建并打开年记。 */
    yearlyEnabled: boolean;
    /** 年记模板；空字符串表示创建空白年记。 */
    yearlyTemplatePath: string;
    /** 年记文档完整路径模板；空字符串表示保存到 /年记/年份年。 */
    yearlyPath: string;
}

interface MultiDailyConfig {
    version: number;
    bindings: DiaryBinding[];
    autoRules: AutoRules;
}

type AutoAction = "off" | "silent" | "open";
type AutoTrigger = "startup" | "rollover";
type AutoRules = Record<PeriodKind, Record<AutoTrigger, AutoAction>>;

interface WorkspaceTemplate {
    path: string;
    label: string;
}

interface OpenFailure {
    label: string;
    kind: PeriodKind;
    /** 这次失败会让哪些原始周期流程无法记录为已完成。 */
    flows: PeriodKind[];
    message: string;
}

interface OpenOutcome {
    opened: string[];
    /** 已创建或已存在、但这次不打开标签页的周期笔记。 */
    prepared: string[];
    already: string[];
    failed: OpenFailure[];
    attemptedKinds: PeriodKind[];
}

type OpenMode = "manual" | "startup" | "rollover";

interface BackfillRequest {
    date: string;
    kinds: PeriodKind[];
}

type SettingsTab = "bindings" | "automation";

const CONFIG_FILE = "config.json";
const LOCAL_CONFIG_KEY = "siyuan-multi-daily:config:v1";
const LAST_AUTO_PREFIX = "siyuan-multi-daily:last-auto-open:";
const LAST_AUTO_WEEKLY_PREFIX = "siyuan-multi-daily:last-auto-open-weekly:";
const LAST_AUTO_YEARLY_PREFIX = "siyuan-multi-daily:last-auto-open-yearly:";
const TOP_BAR_ID = "multiDailyOpenToday";
const BACKFILL_TOP_BAR_ID = "multiDailyBackfill";
const CHECK_INTERVAL_MS = 20_000;
const STARTUP_DELAY_MS = 1_300;
const BETWEEN_TABS_MS = 180;
const HPATH_LOOKUP_ATTEMPTS = 3;
const HPATH_RETRY_DELAY_MS = 220;
const CONFIG_VERSION = 5;
const TEMPLATE_INHERIT = "__inherit__";
const TEMPLATE_NONE = "__none__";
const TEMPLATE_CACHE_MS = 10_000;
const RESTORE_ATTEMPTS = 3;
const RESTORE_RETRY_DELAY_MS = 220;
const RENDERED_TEMPLATE_DIR = ".siyuan-multi-daily";
const RENDERED_TEMPLATE_NAME = "rendered-periodic-template.md";
const RENDERED_TEMPLATE_RELATIVE = `${RENDERED_TEMPLATE_DIR}/${RENDERED_TEMPLATE_NAME}`;
const RENDERED_TEMPLATE_WORKSPACE_PATH = `data/templates/${RENDERED_TEMPLATE_RELATIVE}`;
const ARCHIVED_DAILY_ATTR = "custom-multi-daily-archived-dailynote";
const ARCHIVED_WEEK_ATTR = "custom-multi-daily-archived-week";
const SUNDAY_MIGRATION_LOOKBACK_LIMIT = 500;

const DEFAULT_CONFIG: MultiDailyConfig = {
    version: CONFIG_VERSION,
    bindings: [],
    autoRules: {
        daily: {startup: "open", rollover: "open"},
        weekly: {startup: "open", rollover: "open"},
        yearly: {startup: "open", rollover: "open"},
    },
};

const TOP_BAR_ICON = `<svg viewBox="0 0 24 24" fill="none" style="fill:none" xmlns="http://www.w3.org/2000/svg">
<path d="M12 7C10.2 5.6 7.8 5.2 4.8 5.4V19c3-.2 5.4.2 7.2 1.5 1.8-1.3 4.2-1.7 7.2-1.5V5.4C16.2 5.2 13.8 5.6 12 7Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M12 7v13.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
</svg>`;

const BACKFILL_ICON = `<svg viewBox="0 0 24 24" fill="none" style="fill:none" xmlns="http://www.w3.org/2000/svg">
<path d="M4 12a8 8 0 1 0 2.34-5.66L4 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M4 4.5v4h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M12 8v4.6l3 1.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const api = async <T = unknown>(url: string, data: Record<string, unknown>): Promise<ApiResponse<T>> => {
    return await fetchSyncPost(url, data as never, undefined, false) as unknown as ApiResponse<T>;
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

const dateKey = (date: Date = new Date()): string => dailyKey(date);

const newBindingId = (): string => {
    return `diary-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
};

const normalizeTemplatePath = (value: string): string => {
    const relative = value.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    return relative ? `/${relative}` : "";
};

const isAutoAction = (value: unknown): value is AutoAction => {
    return value === "off" || value === "silent" || value === "open";
};

const makeElement = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    text = "",
): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    if (className) {
        element.className = className;
    }
    if (text) {
        element.textContent = text;
    }
    return element;
};

const normalizeConfig = (raw: unknown): MultiDailyConfig => {
    let source: Record<string, unknown> = {};
    if (raw && typeof raw === "object") {
        source = raw as Record<string, unknown>;
    }
    const bindings: DiaryBinding[] = [];
    if (Array.isArray(source.bindings)) {
        source.bindings.forEach((item) => {
            if (!item || typeof item !== "object") {
                return;
            }
            const candidate = item as Record<string, unknown>;
            bindings.push({
                id: typeof candidate.id === "string" && candidate.id ? candidate.id : newBindingId(),
                notebookId: typeof candidate.notebookId === "string" ? candidate.notebookId : "",
                alias: typeof candidate.alias === "string" ? candidate.alias : "",
                enabled: candidate.enabled !== false,
                // 旧版本没有 templatePath：按 null 处理，继续沿用各笔记本原生日记模板。
                templatePath: typeof candidate.templatePath === "string"
                    ? normalizeTemplatePath(candidate.templatePath)
                    : null,
                // 文档路径是 v0.6.0 新增能力；旧配置缺少字段时留空，完全沿用原有保存位置。
                dailyPath: typeof candidate.dailyPath === "string"
                    ? normalizeDocPathTemplate(candidate.dailyPath)
                    : "",
                // 周记和年记是 v0.3.0 新增能力；旧配置默认不启用，升级不会凭空多出文档。
                weeklyEnabled: candidate.weeklyEnabled === true,
                weeklyTemplatePath: typeof candidate.weeklyTemplatePath === "string"
                    ? normalizeTemplatePath(candidate.weeklyTemplatePath)
                    : "",
                weeklyPath: typeof candidate.weeklyPath === "string"
                    ? normalizeDocPathTemplate(candidate.weeklyPath)
                    : "",
                yearlyEnabled: candidate.yearlyEnabled === true,
                yearlyTemplatePath: typeof candidate.yearlyTemplatePath === "string"
                    ? normalizeTemplatePath(candidate.yearlyTemplatePath)
                    : "",
                yearlyPath: typeof candidate.yearlyPath === "string"
                    ? normalizeDocPathTemplate(candidate.yearlyPath)
                    : "",
            });
        });
    }
    // v0.3 及更早版本只有两个全局开关；升级时等价迁移为“所有周期沿用全局开关”。
    const legacyStartup: AutoAction = source.autoOpenOnStartup === false ? "off" : "open";
    const legacyRollover: AutoAction = source.autoOpenOnRollover === false ? "off" : "open";
    const rawRules = source.autoRules && typeof source.autoRules === "object"
        ? source.autoRules as Record<string, unknown>
        : {};
    const readRule = (kind: PeriodKind, trigger: AutoTrigger, legacy: AutoAction): AutoAction => {
        const rawKind = rawRules[kind];
        if (!rawKind || typeof rawKind !== "object") {
            return legacy;
        }
        const value = (rawKind as Record<string, unknown>)[trigger];
        return isAutoAction(value) ? value : legacy;
    };
    const autoRules: AutoRules = {
        daily: {
            startup: readRule("daily", "startup", legacyStartup),
            rollover: readRule("daily", "rollover", legacyRollover),
        },
        weekly: {
            startup: readRule("weekly", "startup", legacyStartup),
            rollover: readRule("weekly", "rollover", legacyRollover),
        },
        yearly: {
            startup: readRule("yearly", "startup", legacyStartup),
            rollover: readRule("yearly", "rollover", legacyRollover),
        },
    };
    return {
        version: CONFIG_VERSION,
        bindings,
        autoRules,
    };
};

export default class MultiDailyPlugin extends Plugin {
    private config: MultiDailyConfig = {...DEFAULT_CONFIG, bindings: []};
    private notebooks: NotebookInfo[] = [];
    private notebooksFetchedAt = 0;
    private notebooksRequest: Promise<void> | null = null;
    private templates: WorkspaceTemplate[] = [];
    private templatesFetchedAt = 0;
    private templatesRequest: Promise<void> | null = null;

    private dialog: Dialog | null = null;
    private backfillDialog: Dialog | null = null;
    private panel: HTMLDivElement | null = null;
    private statusElement: HTMLDivElement | null = null;
    private activeSettingsTab: SettingsTab = "bindings";
    private expandedBindings = new Set<string>();
    private openSettingsHelp = new Set<string>();

    private busy = false;
    private pendingRollover = false;
    private disposed = false;
    private currentDay = "";
    private startupTimer: number | null = null;
    private checkTimer: number | null = null;

    private readonly handleWake = (): void => {
        if (this.disposed || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
            return;
        }
        this.checkDayRollover();
    };

    async onload(): Promise<void> {
        await this.loadConfig();
        await this.removeRenderedTemplate();
        this.registerTopBar();
        this.registerCommands();
    }

    async onLayoutReady(): Promise<void> {
        if (this.disposed) {
            return;
        }
        this.currentDay = dateKey();
        document.addEventListener("visibilitychange", this.handleWake);
        window.addEventListener("focus", this.handleWake);
        this.checkTimer = window.setInterval(() => this.checkDayRollover(), CHECK_INTERVAL_MS);
        this.startupTimer = window.setTimeout(() => {
            this.startupTimer = null;
            void this.runStartup();
        }, STARTUP_DELAY_MS);
    }

    onunload(): void {
        this.disposed = true;
        if (this.startupTimer !== null) {
            window.clearTimeout(this.startupTimer);
            this.startupTimer = null;
        }
        if (this.checkTimer !== null) {
            window.clearInterval(this.checkTimer);
            this.checkTimer = null;
        }
        document.removeEventListener("visibilitychange", this.handleWake);
        window.removeEventListener("focus", this.handleWake);
        for (const id of [TOP_BAR_ID, BACKFILL_TOP_BAR_ID]) {
            try {
                this.removeTopBar(id);
            } catch (error) {
                console.warn(`[${this.name}] failed to remove top bar button`, error);
            }
        }
        if (this.dialog) {
            try {
                this.dialog.destroy();
            } catch (error) {
                console.warn(`[${this.name}] failed to close settings dialog`, error);
            }
        }
        this.dialog = null;
        if (this.backfillDialog) {
            try {
                this.backfillDialog.destroy();
            } catch (error) {
                console.warn(`[${this.name}] failed to close backfill dialog`, error);
            }
        }
        this.backfillDialog = null;
        this.panel = null;
        this.statusElement = null;
        void this.removeRenderedTemplate();
    }

    async onDataChanged(): Promise<void> {
        if (this.disposed) {
            return;
        }
        await this.loadConfig();
        this.renderSettings();
    }

    async uninstall(): Promise<void> {
        try {
            await this.removeRenderedTemplate();
            localStorage.removeItem(LOCAL_CONFIG_KEY);
            const keys: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && (
                    key.startsWith(LAST_AUTO_PREFIX) ||
                    key.startsWith(LAST_AUTO_WEEKLY_PREFIX) ||
                    key.startsWith(LAST_AUTO_YEARLY_PREFIX)
                )) {
                    keys.push(key);
                }
            }
            keys.forEach((key) => localStorage.removeItem(key));
        } catch (error) {
            console.warn(`[${this.name}] failed to clear plugin state`, error);
        }
    }

    // ------------------------------------------------------------------ i18n

    private t(key: string, vars: Record<string, string | number> = {}): string {
        const dict = (this.i18n || {}) as unknown as Record<string, unknown>;
        let text = String(dict[key] ?? key);
        Object.keys(vars).forEach((name) => {
            text = text.split("${" + name + "}").join(String(vars[name]));
        });
        return text;
    }

    // ------------------------------------------------------------------ config

    private async loadConfig(): Promise<void> {
        let raw: unknown = null;
        try {
            raw = await Promise.race([
                this.loadData(CONFIG_FILE),
                new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2_000)),
            ]);
        } catch (error) {
            console.warn(`[${this.name}] failed to load plugin data`, error);
        }
        if (typeof raw === "string" && raw.trim()) {
            try {
                raw = JSON.parse(raw);
            } catch {
                raw = null;
            }
        }
        if (!raw || typeof raw !== "object") {
            try {
                const cached = localStorage.getItem(LOCAL_CONFIG_KEY);
                raw = cached ? JSON.parse(cached) : null;
            } catch {
                raw = null;
            }
        }
        this.config = normalizeConfig(raw);
    }

    private async persistConfig(): Promise<void> {
        try {
            localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(this.config));
        } catch (error) {
            console.warn(`[${this.name}] failed to cache config locally`, error);
        }
        try {
            const response = await this.saveData(CONFIG_FILE, this.config) as unknown as {code?: number; msg?: string};
            if (response && typeof response.code === "number" && response.code !== 0) {
                console.warn(`[${this.name}] failed to save config`, response);
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to save config`, error);
        }
        this.updateStatusLine();
        this.updateAutoRuleAvailability();
    }

    private workspaceStorageSuffix(): string {
        let workspace = "";
        try {
            workspace = window.siyuan?.config?.system?.workspaceDir || "";
        } catch {
            workspace = "";
        }
        return workspace;
    }

    private lastAutoStorageKey(kind: PeriodKind): string {
        const prefix = kind === "daily"
            ? LAST_AUTO_PREFIX
            : kind === "weekly"
                ? LAST_AUTO_WEEKLY_PREFIX
                : LAST_AUTO_YEARLY_PREFIX;
        return prefix + this.workspaceStorageSuffix();
    }

    private getLastAutoStamp(kind: PeriodKind): string {
        try {
            return localStorage.getItem(this.lastAutoStorageKey(kind)) || "";
        } catch {
            return "";
        }
    }

    private setLastAutoStamp(kind: PeriodKind, stamp: string): void {
        try {
            localStorage.setItem(this.lastAutoStorageKey(kind), stamp);
        } catch (error) {
            console.warn(`[${this.name}] failed to remember auto-open record`, error);
        }
    }

    private clearLastAutoDate(): void {
        for (const kind of ["daily", "weekly", "yearly"] as PeriodKind[]) {
            try {
                localStorage.removeItem(this.lastAutoStorageKey(kind));
            } catch (error) {
                console.warn(`[${this.name}] failed to clear auto-open record`, error);
            }
        }
    }

    private notify(message: string, timeout = 3_500, type: "info" | "error" = "info"): void {
        try {
            showMessage(message, timeout, type);
        } catch (error) {
            console.warn(`[${this.name}] showMessage failed`, error);
        }
    }

    private errorMessage(error: unknown): string {
        if (error instanceof Error && error.message) {
            return error.message;
        }
        if (typeof error === "string" && error) {
            return error;
        }
        if (error && typeof error === "object") {
            const candidate = error as {msg?: unknown; message?: unknown};
            if (typeof candidate.msg === "string" && candidate.msg) {
                return candidate.msg;
            }
            if (typeof candidate.message === "string" && candidate.message) {
                return candidate.message;
            }
        }
        return this.t("errUnknown");
    }

    // ------------------------------------------------------------------ entry points

    private registerTopBar(): void {
        this.addTopBar({
            id: TOP_BAR_ID,
            icon: TOP_BAR_ICON,
            title: this.t("topBarTitle"),
            position: "left",
            callback: () => {
                void this.triggerOpen("manual");
            },
        });
        this.addTopBar({
            id: BACKFILL_TOP_BAR_ID,
            icon: BACKFILL_ICON,
            title: this.t("backfillTopBarTitle"),
            position: "left",
            callback: () => {
                this.openBackfillDialog();
            },
        });
    }

    private registerCommands(): void {
        this.addCommand({
            langKey: "commandOpenToday",
            execute: () => {
                void this.triggerOpen("manual");
            },
        });
        this.addCommand({
            langKey: "commandOpenSettings",
            execute: () => this.openSetting(),
        });
        this.addCommand({
            langKey: "commandBackfill",
            execute: () => this.openBackfillDialog(),
        });
        this.addCommand({
            langKey: "commandResetToday",
            execute: () => {
                this.clearLastAutoDate();
                this.updateStatusLine();
                this.notify(this.t("toastReset"), 2_500);
            },
        });
    }

    private enabledBindings(): DiaryBinding[] {
        return this.config.bindings.filter((binding) => binding.enabled && !!binding.notebookId.trim());
    }

    private labelFor(binding: DiaryBinding): string {
        if (binding.alias.trim()) {
            return binding.alias.trim();
        }
        const notebook = this.notebooks.find((item) => item.id === binding.notebookId);
        return notebook?.name || binding.notebookId || this.t("unconfigured");
    }

    private checkDayRollover(): void {
        if (this.disposed) {
            return;
        }
        const today = dateKey();
        if (!this.currentDay) {
            this.currentDay = today;
            return;
        }
        if (today === this.currentDay) {
            return;
        }
        this.currentDay = today;
        void this.triggerOpen("rollover");
    }

    private async runStartup(): Promise<void> {
        if (this.disposed) {
            return;
        }
        try {
            // 先以只读查找为主地收敛「旧周日日记＋已有同名周记」的并存对，再按规则处理当前周期。
            await this.reconcileExistingSundayCoexistence();
        } catch (error) {
            console.warn(`[${this.name}] failed to reconcile existing Sunday daily notes`, error);
        }
        if (!this.disposed) {
            await this.triggerOpen("startup");
        }
    }

    private async triggerOpen(mode: OpenMode): Promise<void> {
        if (this.disposed) {
            return;
        }
        if (this.busy) {
            if (mode === "rollover") {
                this.pendingRollover = true;
            }
            if (mode === "manual") {
                this.notify(this.t("toastBusy"), 2_200);
            }
            return;
        }
        const targets = this.enabledBindings();
        if (targets.length === 0) {
            if (mode === "manual") {
                this.notify(this.t("toastNoBindings"), 4_000, "error");
            }
            return;
        }
        const stamps = periodStamps();
        const requestedKinds = this.duePeriodKinds(mode, stamps);
        if (requestedKinds.length === 0) {
            return;
        }
        const openKinds = new Set<PeriodKind>();
        requestedKinds.forEach((kind) => {
            if (mode === "manual" || this.config.autoRules[kind][mode] === "open") {
                openKinds.add(kind);
            }
        });

        this.busy = true;
        try {
            const outcome = await this.openBindings(targets, stamps, requestedKinds, openKinds);
            const failedKinds = new Set<PeriodKind>();
            outcome.failed.forEach((failure) => failure.flows.forEach((flow) => failedKinds.add(flow)));
            for (const kind of outcome.attemptedKinds) {
                if (!failedKinds.has(kind)) {
                    this.setLastAutoStamp(kind, this.stampForKind(stamps, kind));
                }
            }
            const openedNames = outcome.opened.join("、");
            const alreadyNames = outcome.already.join("、");
            if (mode === "manual") {
                if (outcome.opened.length === 0 && outcome.already.length > 0) {
                    this.notify(this.t("toastAllOpen", {names: alreadyNames}), 3_800);
                } else if (outcome.opened.length > 0) {
                    let message = this.t("toastManualOpened", {count: outcome.opened.length});
                    if (outcome.already.length > 0) {
                        message += "；" + this.t("toastSomeOpen", {names: alreadyNames});
                    } else {
                        message += "：" + openedNames;
                    }
                    this.notify(message, 4_200);
                }
            } else if (outcome.opened.length > 0) {
                this.notify(this.t("toastAutoOpened", {count: outcome.opened.length}), 3_800);
            }
            if (outcome.failed.length > 0) {
                const detail = outcome.failed.map((failure) => `${failure.label}：${failure.message}`).join("；");
                this.notify(this.t("toastFailed", {names: detail}), 6_500, "error");
            }
        } finally {
            this.finishBusy();
        }
    }

    private finishBusy(): void {
        this.busy = false;
        this.updateStatusLine();
        if (this.pendingRollover && !this.disposed) {
            this.pendingRollover = false;
            void this.triggerOpen("rollover");
        }
    }

    private stampForKind(stamps: PeriodStamps, kind: PeriodKind): string {
        if (kind === "daily") {
            return stamps.daily;
        }
        if (kind === "weekly") {
            return stamps.weekly.key;
        }
        return stamps.yearly.key;
    }

    private hasEnabledKind(kind: PeriodKind): boolean {
        return this.config.bindings.some((binding) => {
            if (!binding.enabled || !binding.notebookId.trim()) {
                return false;
            }
            return kind === "daily" || (kind === "weekly" ? binding.weeklyEnabled : binding.yearlyEnabled);
        });
    }

    private duePeriodKinds(mode: OpenMode, stamps: PeriodStamps): PeriodKind[] {
        const kinds: PeriodKind[] = ["daily", "weekly", "yearly"];
        return kinds.filter((kind) => {
            if (!this.hasEnabledKind(kind)) {
                return false;
            }
            if (mode !== "manual" && this.config.autoRules[kind][mode] === "off") {
                return false;
            }
            return mode === "manual" || this.getLastAutoStamp(kind) !== this.stampForKind(stamps, kind);
        });
    }

    private isDocumentOpen(id: string): boolean {
        try {
            for (const editor of getAllEditor() || []) {
                const candidate = editor as unknown as {
                    block?: {rootID?: string};
                    protyle?: {block?: {rootID?: string}};
                };
                if (candidate.block?.rootID === id || candidate.protyle?.block?.rootID === id) {
                    return true;
                }
            }
        } catch (error) {
            console.warn(`[${this.name}] getAllEditor failed`, error);
        }
        try {
            for (const tab of getAllTabs("Editor") || []) {
                const candidate = tab as unknown as {
                    headElement?: Element | null;
                    model?: {
                        editor?: {protyle?: {block?: {rootID?: string}}};
                        block?: {rootID?: string};
                    };
                };
                if (candidate.model?.editor?.protyle?.block?.rootID === id || candidate.model?.block?.rootID === id) {
                    return true;
                }
                // Background tabs restored after a restart may not have a live editor model yet.
                // SiYuan stores the tab's initial document identity in data-initdata.
                const initData = candidate.headElement?.getAttribute("data-initdata");
                if (initData) {
                    try {
                        const parsed = JSON.parse(initData) as {instance?: string; rootId?: string; blockId?: string};
                        if (parsed.instance === "Editor" && (parsed.rootId === id || parsed.blockId === id)) {
                            return true;
                        }
                    } catch {
                        // Ignore malformed tab metadata and continue with the other checks.
                    }
                }
            }
        } catch (error) {
            console.warn(`[${this.name}] getAllTabs failed`, error);
        }
        return false;
    }

    private scopeLabel(binding: DiaryBinding, kind: PeriodKind): string {
        const label = this.labelFor(binding);
        if (kind === "daily") {
            return label;
        }
        return `${label} · ${this.t(kind === "weekly" ? "kindWeekly" : "kindYearly")}`;
    }

    private bindingHasKind(binding: DiaryBinding, kind: PeriodKind): boolean {
        return kind === "daily" || (kind === "weekly" ? binding.weeklyEnabled : binding.yearlyEnabled);
    }

    private async openBindings(
        bindings: DiaryBinding[],
        stamps: PeriodStamps,
        requestedKinds: PeriodKind[],
        openKinds: Set<PeriodKind>,
    ): Promise<OpenOutcome> {
        const outcome: OpenOutcome = {opened: [], prepared: [], already: [], failed: [], attemptedKinds: []};
        const seenDocIds = new Set<string>();
        const attemptedKinds = new Set<PeriodKind>();
        const readyToOpen: Array<{
            label: string;
            kind: PeriodKind;
            flows: PeriodKind[];
            order: number;
            docId: string;
        }> = [];
        const flows: PeriodKind[] = ["daily", "weekly", "yearly"];

        // Phase 1: create every requested daily/weekly/yearly note first, in binding order.
        // A template may query another diary in the same period (for example, a task diary
        // embedding the notes diary), so all documents must exist before any tab is opened
        // and its template is rendered.
        for (const binding of bindings) {
            if (this.disposed) {
                break;
            }
            // 周日时日记流程和周记流程都落到同一篇周记；先按实际目标合并，确保只创建一次、
            // 只计算一次打开结果，同时保留两条流程各自的动作与处理记录。
            const tasks: Array<{kind: PeriodKind; flows: PeriodKind[]; open: boolean}> = [];
            for (const flow of flows) {
                if (!requestedKinds.includes(flow) || !this.bindingHasKind(binding, flow)) {
                    continue;
                }
                const targetKind = effectivePeriodKind(flow, stamps.daily);
                let task = tasks.find((item) => item.kind === targetKind);
                if (!task) {
                    task = {kind: targetKind, flows: [], open: false};
                    tasks.push(task);
                }
                task.flows.push(flow);
                if (openKinds.has(flow)) {
                    task.open = true;
                }
            }
            for (const task of tasks) {
                task.flows.forEach((flow) => attemptedKinds.add(flow));
                const label = this.scopeLabel(binding, task.kind);
                try {
                    const docId = await this.createNoteForBinding(binding, task.kind, stamps);
                    if (!task.open) {
                        outcome.prepared.push(label);
                        continue;
                    }
                    if (seenDocIds.has(docId) || this.isDocumentOpen(docId)) {
                        seenDocIds.add(docId);
                        outcome.already.push(label);
                        continue;
                    }
                    seenDocIds.add(docId);
                    readyToOpen.push({
                        label,
                        kind: task.kind,
                        flows: task.flows.slice(),
                        order: readyToOpen.length,
                        docId,
                    });
                } catch (error) {
                    outcome.failed.push({
                        label,
                        kind: task.kind,
                        flows: task.flows.slice(),
                        message: this.errorMessage(error),
                    });
                }
            }
        }
        outcome.attemptedKinds = Array.from(attemptedKinds);

        // Phase 2: open yearly/weekly notes before the current daily notes. Binding order
        // stays intact inside each kind, and the last enabled diary's daily note becomes
        // the active tab as before. The short pause lets the UI settle between tabs.
        const openPriority: Record<PeriodKind, number> = {weekly: 0, yearly: 1, daily: 2};
        const openQueue = readyToOpen.slice().sort((a, b) => {
            return openPriority[a.kind] - openPriority[b.kind] || a.order - b.order;
        });
        for (const item of openQueue) {
            if (this.disposed) {
                break;
            }
            try {
                // 不要带 cb-get-all：思源把带该标记的加载当作聚焦式整块加载，会一直显示「退出聚焦」按钮。
                await openTab({
                    app: this.app,
                    doc: {
                        id: item.docId,
                        action: ["cb-get-focusfirst"],
                    },
                    openNewTab: true,
                });
                outcome.opened.push(item.label);
                await sleep(BETWEEN_TABS_MS);
            } catch (error) {
                outcome.failed.push({
                    label: item.label,
                    kind: item.kind,
                    flows: item.flows,
                    message: this.errorMessage(error),
                });
            }
        }
        return outcome;
    }

    /**
     * 把绑定的文档路径模板展开成完整历史路径；错误信息使用当前语言给出原因。
     * 模板为空字符串时不调用这里，由各周期沿用原有保存位置。
     */
    private expandBindingPath(
        template: string,
        variables: Record<string, string>,
        labelKey: string,
    ): ExpandedDocPath {
        try {
            return expandDocPathTemplate(template, variables);
        } catch (error) {
            if (error instanceof DocPathTemplateError) {
                let reason: string;
                if (error.code === "unknown-variable") {
                    reason = this.t("pathErrUnknownVar", {name: error.detail});
                } else if (error.code === "empty-segment") {
                    reason = this.t("pathErrEmptySegment");
                } else if (error.code === "invalid-segment") {
                    reason = this.t("pathErrInvalidSegment", {segment: error.detail});
                } else {
                    reason = this.t("pathErrEmpty");
                }
                throw new Error(this.t("errPathInvalid", {label: this.t(labelKey), msg: reason}));
            }
            throw error;
        }
    }

    private expandDailyPath(template: string, date: string): ExpandedDocPath {
        const variables = dailyPathVariables(date);
        if (!variables) {
            throw new Error(this.t("errDate"));
        }
        return this.expandBindingPath(template, variables, "dailyPathLabel");
    }

    private expandWeeklyPath(template: string, weekly: WeeklyStamp): ExpandedDocPath {
        return this.expandBindingPath(template, periodPathVariables("weekly", weekly), "weeklyPathLabel");
    }

    private expandYearlyPath(template: string, yearly: YearlyStamp): ExpandedDocPath {
        return this.expandBindingPath(template, periodPathVariables("yearly", yearly), "yearlyPathLabel");
    }

    private async createNoteForBinding(
        binding: DiaryBinding,
        kind: PeriodKind,
        stamps: PeriodStamps,
    ): Promise<string> {
        if (kind === "daily") {
            return await this.createDailyNoteForBinding(binding, stamps.daily);
        }
        const stamp = kind === "weekly" ? stamps.weekly : stamps.yearly;
        const templatePath = kind === "weekly"
            ? binding.weeklyTemplatePath
            : binding.yearlyTemplatePath;
        return await this.ensurePeriodicNote(
            binding,
            kind,
            stamp as PeriodStamps["weekly"] | PeriodStamps["yearly"],
            templatePath,
        );
    }

    /**
     * 思源没有原生周记／年记接口，复用 native getIDsByHPath 先判重，再用 createDocWithMd 创建。
     * 两者都按文档的精确历史路径定位；已有文档原样复用，绝不对它重新套用或覆盖模板。
     */
    private async findDocumentByHPath(notebookId: string, hpath: string): Promise<string | null> {
        let lastMessage = this.t("errUnknown");
        for (let attempt = 0; attempt < HPATH_LOOKUP_ATTEMPTS; attempt++) {
            try {
                const response = await api<string[]>("/api/filetree/getIDsByHPath", {
                    notebook: notebookId,
                    path: hpath,
                });
                if (response && response.code === 0 && Array.isArray(response.data)) {
                    const id = response.data.find((item) => typeof item === "string" && item.length > 0);
                    return id || null;
                }
                lastMessage = response?.msg || this.t("errUnknown");
            } catch (error) {
                lastMessage = this.errorMessage(error);
            }
            if (attempt + 1 < HPATH_LOOKUP_ATTEMPTS) {
                await sleep(HPATH_RETRY_DELAY_MS);
            }
        }
        throw new Error(this.t("errLookupHPath", {msg: lastMessage}));
    }

    /**
     * 读取思源对指定日期在原生日记配置中的预览，不创建日记。
     * Existed/ID 也用于发现升级前已经存在的周日日记；HPath 是周记父目录与迁移位置的依据。
     */
    private async getNativeDailyInfo(notebookId: string, date: string): Promise<{
        id: string;
        hpath: string;
        existed: boolean;
    }> {
        let lastMessage = this.t("errUnknown");
        for (let attempt = 0; attempt < HPATH_LOOKUP_ATTEMPTS; attempt++) {
            try {
                const response = await api<{id?: string; hPath?: string; existed?: boolean}>("/api/filetree/getDailyNoteInfo", {
                    notebook: notebookId,
                    date,
                });
                const hPath = typeof response?.data?.hPath === "string" ? response.data.hPath.trim() : "";
                if (response && response.code === 0 && hPath) {
                    return {
                        id: typeof response.data?.id === "string" ? response.data.id : "",
                        hpath: hPath,
                        existed: response.data?.existed === true,
                    };
                }
                lastMessage = response?.msg || this.t("errUnknown");
            } catch (error) {
                lastMessage = this.errorMessage(error);
            }
            if (attempt + 1 < HPATH_LOOKUP_ATTEMPTS) {
                await sleep(HPATH_RETRY_DELAY_MS);
            }
        }
        throw new Error(this.t("errDailyPath", {date, msg: lastMessage}));
    }

    /**
     * moveDocsByID 的目标必须是现有的笔记本或父文档。周记目标通常与原生周日日记共享父目录；
     * 未来周期尚未有月份文档时，沿目标完整路径创建缺少的普通上级文档。
     */
    private async ensureMoveParent(notebookId: string, targetPath: string): Promise<string> {
        const segments = targetPath.split("/").filter((segment) => segment.length > 0);
        segments.pop();
        if (segments.length === 0) {
            return notebookId;
        }
        const parentPath = `/${segments.join("/")}`;
        const existing = await this.findDocumentByHPath(notebookId, parentPath);
        if (existing) {
            return existing;
        }
        const response = await api<string>("/api/filetree/createDocWithMd", {
            notebook: notebookId,
            path: parentPath,
            markdown: "",
        });
        if (!response || response.code !== 0 || typeof response.data !== "string" || !response.data) {
            throw new Error(this.t("errEnsurePeriodParent", {msg: response?.msg || this.t("errUnknown")}));
        }
        return response.data;
    }

    /**
     * 旧版本把周记固定保存在 /周记/ISO年/周标题。升级后保留原文档 ID、内容和子文档，只移动位置；
     * 新路径已有文档时直接复用新文档，绝不覆盖或合并旧文档。
     */
    private async migrateLegacyWeeklyNote(
        notebookId: string,
        legacyId: string,
        targetPath: string,
        legacyPath: string,
    ): Promise<string> {
        try {
            await this.moveDocumentToPath(
                notebookId,
                legacyId,
                legacyPath,
                targetPath,
                leafTitleOfHPath(targetPath),
            );
            await this.cleanupLegacyWeeklyFolders(notebookId, legacyPath);
            return legacyId;
        } catch (error) {
            throw new Error(this.t("errWeeklyMigrate", {msg: this.errorMessage(error)}));
        }
    }

    /** 只把「仅含空段落、且没有子文档」的文档视为空白；普通块有内容或仍有子文档时一律不算空白。 */
    private async isDocumentBlank(notebookId: string, docId: string): Promise<boolean> {
        try {
            const children = await api<Array<{id?: string;type?: string}>>("/api/block/getChildBlocks", {id: docId});
            if (!children || children.code !== 0 || !Array.isArray(children.data)) {
                return false;
            }
            for (const child of children.data) {
                if (child.type !== "p" || typeof child.id !== "string" || !child.id) {
                    return false;
                }
                const kramdown = await api<{kramdown?: string}>("/api/block/getBlockKramdown", {id: child.id});
                if (!kramdown || kramdown.code !== 0 || typeof kramdown.data?.kramdown !== "string") {
                    return false;
                }
                const content = kramdown.data.kramdown
                    .split(/\r?\n/)
                    .filter((line) => !/^\{:[^}]*\}$/.test(line.trim()))
                    .join("\n")
                    .trim();
                if (content) {
                    return false;
                }
            }
            const location = await api<{path?: string}>("/api/filetree/getPathByID", {id: docId});
            if (!location || location.code !== 0 || typeof location.data?.path !== "string" || !location.data.path) {
                return false;
            }
            const listing = await api<{files?: unknown[]}>("/api/filetree/listDocsByPath", {
                notebook: notebookId,
                path: location.data.path,
            });
            return !!listing && listing.code === 0 && Array.isArray(listing.data?.files) && listing.data.files.length === 0;
        } catch (error) {
            console.warn(`[${this.name}] failed to inspect legacy weekly folder`, error);
            return false;
        }
    }

    /** 从最深的 ISO 年份目录向根目录逐级清理；遇到任何有内容或子文档的目录立即停止。 */
    private async cleanupLegacyWeeklyFolders(notebookId: string, legacyPath: string): Promise<void> {
        try {
            const segments = legacyPath.split("/").filter((segment) => segment.length > 0);
            for (let length = segments.length - 1; length >= 1; length--) {
                const ancestorPath = `/${segments.slice(0, length).join("/")}`;
                const ancestorId = await this.findDocumentByHPath(notebookId, ancestorPath);
                if (!ancestorId) {
                    continue;
                }
                if (!await this.isDocumentBlank(notebookId, ancestorId)) {
                    break;
                }
                const response = await api<null>("/api/filetree/removeDocByID", {id: ancestorId});
                if (!response || response.code !== 0) {
                    console.warn(`[${this.name}] failed to remove empty legacy weekly folder`, response);
                    break;
                }
            }
        } catch (error) {
            // 旧周记已经移动成功；残留的空目录可以在之后重试，不影响本次使用。
            console.warn(`[${this.name}] failed to clean legacy weekly folders`, error);
        }
    }

    private async waitForDocumentAtHPath(notebookId: string, hpath: string, expectedId: string): Promise<string | null> {
        let last: string | null = null;
        for (let attempt = 0; attempt < 6; attempt++) {
            last = await this.findDocumentByHPath(notebookId, hpath);
            if (last === expectedId) {
                return last;
            }
            await sleep(140);
        }
        return last;
    }

    private async renameDocument(id: string, title: string): Promise<void> {
        const response = await api<null>("/api/filetree/renameDocByID", {id, title});
        if (!response || response.code !== 0) {
            throw new Error(response?.msg || this.t("errUnknown"));
        }
    }

    private async moveDocumentUnder(id: string, parentId: string): Promise<void> {
        const response = await api<null>("/api/filetree/moveDocsByID", {
            fromIDs: [id],
            toID: parentId,
        });
        if (!response || response.code !== 0) {
            throw new Error(response?.msg || this.t("errUnknown"));
        }
    }

    /**
     * 把已有文档无损移动到指定历史路径：父目录不同才移动（缺少的上级目录自动创建），
     * 叶子标题不同才改名，最后确认同一文档确实位于目标路径。
     */
    private async moveDocumentToPath(
        notebookId: string,
        docId: string,
        currentHPath: string,
        targetPath: string,
        targetTitle: string,
    ): Promise<void> {
        if (currentHPath === targetPath) {
            return;
        }
        if (parentHPathOf(currentHPath) !== parentHPathOf(targetPath)) {
            const parentId = await this.ensureMoveParent(notebookId, targetPath);
            await this.moveDocumentUnder(docId, parentId);
        }
        if (leafTitleOfHPath(currentHPath) !== targetTitle) {
            await this.renameDocument(docId, targetTitle);
        }
        const moved = await this.waitForDocumentAtHPath(notebookId, targetPath, docId);
        if (moved !== docId) {
            throw new Error(this.t("errPathMoveVerify"));
        }
    }

    private async setDocumentAttrsWithRetry(id: string, attrs: Record<string, string>): Promise<void> {
        let lastError: unknown = new Error(this.t("errUnknown"));
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const response = await api<null>("/api/attr/setBlockAttrs", {id, attrs});
                if (response && response.code === 0) {
                    return;
                }
                lastError = new Error(response?.msg || this.t("errUnknown"));
            } catch (error) {
                lastError = error;
            }
            await sleep(180);
        }
        throw lastError;
    }

    /**
     * 收敛同一周日的原生日记 D 与周记 W，保证目标路径最终只由一篇周记承担：
     * - 只有 D：原地改为周标题，或在自定义周记路径下无损移动并改名，同一文档 ID、正文、属性、引用和子文档全部保留；
     * - D 与空白的 W 并存：保留有内容的 D 作为周记，把空 W 归档为 D 的子文档；
     * - D 与非空 W 并存：保留已有 W，把 D 无损归档为 W 的子文档。
     * 归档只移动结构和标题，不改正文；D 的日记标记移入归档属性，避免再次被原生日记接口当作活动日记。
     */
    private async reconcileSundayDaily(
        notebookId: string,
        weekly: WeeklyStamp,
        targetPath: string,
        dailyId: string,
        dailyHPath: string,
        existingWeekly: string | null,
    ): Promise<string> {
        const targetTitle = leafTitleOfHPath(targetPath) || weekly.title;
        try {
            if (existingWeekly === dailyId) {
                return dailyId;
            }
            if (!existingWeekly) {
                await this.moveDocumentToPath(notebookId, dailyId, dailyHPath, targetPath, targetTitle);
                return dailyId;
            }
            const weeklyBlank = await this.isDocumentBlank(notebookId, existingWeekly);
            if (weeklyBlank) {
                const archiveTitle = this.t("archivedBlankWeeklyTitle", {title: weekly.title});
                await this.renameDocument(existingWeekly, archiveTitle);
                await this.moveDocumentUnder(existingWeekly, dailyId);
                await this.moveDocumentToPath(notebookId, dailyId, dailyHPath, targetPath, targetTitle);
                return dailyId;
            }

            const compact = weekly.end.replace(/-/g, "");
            const archiveTitle = this.t("archivedSundayDailyTitle", {date: weekly.end});
            await this.renameDocument(dailyId, archiveTitle);
            await this.moveDocumentUnder(dailyId, existingWeekly);
            await this.setDocumentAttrsWithRetry(dailyId, {
                [`custom-dailynote-${compact}`]: "",
                [ARCHIVED_DAILY_ATTR]: compact,
                [ARCHIVED_WEEK_ATTR]: weekly.key,
            });
            const canonical = await this.waitForDocumentAtHPath(notebookId, targetPath, existingWeekly);
            if (canonical !== existingWeekly) {
                throw new Error(this.t("errSundayWeeklyVerify"));
            }
            return existingWeekly;
        } catch (error) {
            throw new Error(this.t("errSundayMigrate", {msg: this.errorMessage(error)}));
        }
    }

    /**
     * 启动时只查找「已经并存」的周日日记与周记，并增量收敛它们；单独存在的旧日记不批量改写，
     * 等该周期真正被再次打开、补记或自动处理时再按需迁移。这样升级不会无缘无故改动多年历史日记。
     */
    private async reconcileExistingSundayCoexistence(): Promise<void> {
        const notebooks = Array.from(new Set(
            this.enabledBindings().map((binding) => binding.notebookId.trim()).filter((id) => /^[A-Za-z0-9-]+$/.test(id)),
        ));
        for (const notebookId of notebooks) {
            if (this.disposed) {
                return;
            }
            const binding = this.enabledBindings().find((item) => item.notebookId.trim() === notebookId);
            if (!binding) {
                continue;
            }
            let rows: Array<{id?: unknown; hpath?: unknown; ial?: unknown}> = [];
            try {
                const response = await api<Array<{id?: unknown; hpath?: unknown; ial?: unknown}>>("/api/query/sql", {
                    stmt: `SELECT id, hpath, ial FROM blocks WHERE type = 'd' AND box = '${notebookId}' `
                        + `AND ial LIKE '%custom-dailynote-%' AND ial NOT LIKE '%${ARCHIVED_DAILY_ATTR}%' `
                        + `LIMIT ${SUNDAY_MIGRATION_LOOKBACK_LIMIT}`,
                });
                if (response && response.code === 0 && Array.isArray(response.data)) {
                    rows = response.data;
                }
            } catch (error) {
                console.warn(`[${this.name}] failed to query existing Sunday daily notes`, error);
                continue;
            }
            for (const row of rows) {
                if (this.disposed) {
                    return;
                }
                const id = typeof row.id === "string" ? row.id : "";
                const hpath = typeof row.hpath === "string" ? row.hpath.trim() : "";
                const ial = typeof row.ial === "string" ? row.ial : "";
                const stampMatch = /custom-dailynote-(\d{8})=/.exec(ial);
                if (!id || !hpath || !stampMatch) {
                    continue;
                }
                const compact = stampMatch[1];
                const dateValue = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
                const date = parseDateKey(dateValue);
                if (!date || date.getDay() !== 0) {
                    continue;
                }
                try {
                    const weekly = periodStamps(date).weekly;
                    let targetPath: string;
                    if (binding.weeklyPath) {
                        // 自定义周记路径：与打开该周时使用同一套模板变量，避免启动收敛和实际打开落到不同位置。
                        targetPath = this.expandWeeklyPath(binding.weeklyPath, weekly).path;
                    } else {
                        targetPath = weeklyPathForSunday(hpath, weekly.title);
                    }
                    // 已经迁移成周记的文档保留原 ID 与日记属性，位置本身就是周记；无需重复处理。
                    if (targetPath === hpath) {
                        continue;
                    }
                    const existingWeekly = await this.findDocumentByHPath(notebookId, targetPath);
                    if (!existingWeekly || existingWeekly === id) {
                        continue;
                    }
                    await this.reconcileSundayDaily(notebookId, weekly, targetPath, id, hpath, existingWeekly);
                } catch (error) {
                    console.warn(`[${this.name}] failed to reconcile Sunday daily note ${id}`, error);
                }
            }
        }
    }

    private async assertWorkspaceTemplate(templatePath: string): Promise<void> {
        const wanted = normalizeTemplatePath(templatePath);
        const response = await api<{templates?: Array<{relativePath?: string; path?: string}>}>(
            "/api/search/searchTemplate",
            {k: ""},
        );
        if (!response || response.code !== 0) {
            throw new Error(this.t("errTemplates"));
        }
        const templates = this.collectWorkspaceTemplates(response.data?.templates);
        this.templates = templates;
        this.templatesFetchedAt = Date.now();
        if (!templates.some((template) => template.path === wanted)) {
            throw new Error(this.t("errTemplateMissing", {template: wanted.replace(/^\//, "")}));
        }
    }

    private collectTemplateVars(
        kind: "weekly" | "yearly",
        stamp: PeriodStamps["weekly"] | PeriodStamps["yearly"],
        noteTitleOverride?: string,
    ): Record<string, string> {
        const variables = periodTemplateVariables(kind, stamp);
        if (noteTitleOverride) {
            variables.noteTitle = noteTitleOverride;
        }
        return variables;
    }

    /**
     * 原生日志模板会读取系统当前时间；周期变量则由插件按所选周期替换成普通文本。
     * 只有确实发生替换时才写一份隐藏的临时模板供本次创建使用，不含占位符的模板原样直用。
     */
    private async prepareRenderedTemplate(
        templatePath: string,
        kind: "weekly" | "yearly",
        stamp: PeriodStamps["weekly"] | PeriodStamps["yearly"],
        noteTitleOverride?: string,
    ): Promise<{path: string; temporary: boolean}> {
        const wanted = normalizeTemplatePath(templatePath);
        const relative = wanted.replace(/^\//, "");
        const response = await api<{content?: string}>("/api/template/manage", {
            action: "read",
            path: relative,
        });
        if (!response || response.code !== 0 || typeof response.data?.content !== "string") {
            throw new Error(this.t("errTemplateRead", {
                template: relative,
                msg: response?.msg || this.t("errUnknown"),
            }));
        }
        const expanded = expandPeriodTemplate(
            response.data.content,
            this.collectTemplateVars(kind, stamp, noteTitleOverride),
        );
        if (!expanded.changed) {
            return {path: wanted, temporary: false};
        }

        await this.removeRenderedTemplate();
        const form = new FormData();
        form.append("path", RENDERED_TEMPLATE_WORKSPACE_PATH);
        form.append("isDir", "false");
        form.append("app", this.app.appId);
        form.append("file", new Blob([expanded.content], {type: "text/markdown;charset=utf-8"}), RENDERED_TEMPLATE_NAME);
        const written = await fetchSyncPost("/api/file/putFile", form as never, undefined, false) as unknown as ApiResponse<null>;
        if (!written || written.code !== 0) {
            await this.removeRenderedTemplate();
            throw new Error(this.t("errTemplateRender", {msg: written?.msg || this.t("errUnknown")}));
        }
        return {path: `/${RENDERED_TEMPLATE_RELATIVE}`, temporary: true};
    }

    private async removeRenderedTemplate(): Promise<void> {
        try {
            const response = await api<null>("/api/file/removeFile", {
                path: RENDERED_TEMPLATE_WORKSPACE_PATH,
                app: this.app.appId,
            });
            if (response && response.code !== 0 && response.code !== 404) {
                console.warn(`[${this.name}] failed to remove rendered template`, response);
            }
        } catch (error) {
            console.warn(`[${this.name}] failed to remove rendered template`, error);
        }
    }

    private async ensurePeriodicNote(
        binding: DiaryBinding,
        kind: "weekly" | "yearly",
        stamp: PeriodStamps["weekly"] | PeriodStamps["yearly"],
        templatePath: string,
    ): Promise<string> {
        const notebookId = binding.notebookId;
        let targetPath = "";
        let targetTitle = "";
        if (kind === "weekly") {
            const weekly = stamp as PeriodStamps["weekly"];
            const daily = await this.getNativeDailyInfo(notebookId, weekly.end);
            if (binding.weeklyPath) {
                // 自定义周记路径：完整路径模板展开后，最后一段就是周记文档标题。
                const expanded = this.expandWeeklyPath(binding.weeklyPath, weekly);
                targetPath = expanded.path;
                targetTitle = expanded.title;
            } else {
                try {
                    targetTitle = weekly.title;
                    targetPath = weeklyPathForSunday(daily.hpath, weekly.title);
                } catch (error) {
                    throw new Error(this.t("errDailyPath", {date: weekly.end, msg: this.errorMessage(error)}));
                }
            }
            const existing = await this.findDocumentByHPath(notebookId, targetPath);
            if (daily.existed && daily.id) {
                // 周日日记不再单独保留：同一 ID 归位到周记路径，或与已有周记安全收敛。
                return await this.reconcileSundayDaily(notebookId, weekly, targetPath, daily.id, daily.hpath, existing);
            }
            if (existing) {
                return existing;
            }
            const legacyId = await this.findDocumentByHPath(notebookId, weekly.legacyPath);
            if (legacyId) {
                return await this.migrateLegacyWeeklyNote(notebookId, legacyId, targetPath, weekly.legacyPath);
            }
        } else {
            const yearly = stamp as PeriodStamps["yearly"];
            if (binding.yearlyPath) {
                const expanded = this.expandYearlyPath(binding.yearlyPath, yearly);
                targetPath = expanded.path;
                targetTitle = expanded.title;
            } else {
                targetPath = yearly.path;
                targetTitle = yearly.title;
            }
            const existing = await this.findDocumentByHPath(notebookId, targetPath);
            if (existing) {
                return existing;
            }
        }
        const wanted = normalizeTemplatePath(templatePath);
        let prepared: {path: string; temporary: boolean} | null = null;
        if (wanted) {
            // createDocWithMd 对不存在的模板只记错误并仍创建空文档，因此必须先核验模板。
            await this.assertWorkspaceTemplate(wanted);
            prepared = await this.prepareRenderedTemplate(wanted, kind, stamp, targetTitle);
        }
        const request: Record<string, unknown> = {
            notebook: notebookId,
            path: targetPath,
            markdown: "",
        };
        if (prepared) {
            request.docCreateTemplatePath = prepared.path;
        }
        let response: ApiResponse<string>;
        try {
            response = await api<string>("/api/filetree/createDocWithMd", request);
        } finally {
            if (prepared?.temporary) {
                await this.removeRenderedTemplate();
            }
        }
        if (!response || response.code !== 0 || typeof response.data !== "string" || !response.data) {
            throw new Error(this.t("errCreate", {msg: response?.msg || this.t("errUnknown")}));
        }
        return response.data;
    }

    private async requestCreateDailyNote(binding: DiaryBinding, date: string): Promise<string> {
        const response = await api<{id?: string}>("/api/filetree/createDailyNote", {
            notebook: binding.notebookId,
            date,
            app: this.app.appId,
        });
        if (!response || response.code !== 0 || !response.data?.id) {
            throw new Error(response?.msg || this.t("errUnknown"));
        }
        return response.data.id;
    }

    private async getNotebookDailyTemplate(notebookId: string): Promise<string> {
        const response = await api<{conf?: {dailyNoteTemplatePath?: string}}>("/api/notebook/getNotebookConf", {
            notebook: notebookId,
        });
        if (!response || response.code !== 0 || !response.data?.conf) {
            throw new Error(response?.msg || this.t("errUnknown"));
        }
        return typeof response.data.conf.dailyNoteTemplatePath === "string"
            ? response.data.conf.dailyNoteTemplatePath
            : "";
    }

    private async setNotebookDailyTemplate(notebookId: string, templatePath: string): Promise<string> {
        const response = await api<{dailyNoteTemplatePath?: string}>("/api/notebook/setNotebookConf", {
            notebook: notebookId,
            conf: {dailyNoteTemplatePath: templatePath},
        });
        if (!response || response.code !== 0) {
            throw new Error(response?.msg || this.t("errUnknown"));
        }
        return typeof response.data?.dailyNoteTemplatePath === "string"
            ? response.data.dailyNoteTemplatePath
            : templatePath;
    }

    /** 按思源的日记日期属性查找这一天是否已经有日记文档（不限定保存路径）。 */
    private async findDailyNoteByDate(notebookId: string, date: string): Promise<string | null> {
        const compact = date.replace(/-/g, "");
        const box = notebookId.replace(/'/g, "''");
        let lastMessage = this.t("errUnknown");
        for (let attempt = 0; attempt < HPATH_LOOKUP_ATTEMPTS; attempt++) {
            try {
                const response = await api<Array<{id?: unknown}>>("/api/query/sql", {
                    stmt: `SELECT id FROM blocks WHERE type = 'd' AND box = '${box}' `
                        + `AND ial LIKE '%custom-dailynote-${compact}=%' LIMIT 1`,
                });
                if (response && response.code === 0 && Array.isArray(response.data)) {
                    const row = response.data[0];
                    return row && typeof row.id === "string" && row.id ? row.id : null;
                }
                lastMessage = response?.msg || this.t("errUnknown");
            } catch (error) {
                lastMessage = this.errorMessage(error);
            }
            if (attempt + 1 < HPATH_LOOKUP_ATTEMPTS) {
                await sleep(HPATH_RETRY_DELAY_MS);
            }
        }
        throw new Error(this.t("errLookupDaily", {msg: lastMessage}));
    }

    /**
     * 绑定填写了自定义日记路径时不走原生 createDailyNote（它只按笔记本自己的 dailyNoteSavePath 保存），
     * 而是按路径模板展开后用 createDocWithMd 创建，并补上思源识别日记用的 custom-dailynote-YYYYMMDD 属性。
     * 这一天已经有日记（无论保存在哪里）时直接复用，不移动也不覆盖原有文档。
     */
    private async createCustomPathDailyNote(binding: DiaryBinding, date: string): Promise<string> {
        const expanded = this.expandDailyPath(binding.dailyPath, date);
        const notebookId = binding.notebookId;
        const existingByDate = await this.findDailyNoteByDate(notebookId, date);
        if (existingByDate) {
            return existingByDate;
        }
        const compact = date.replace(/-/g, "");
        const dailyAttrs = {[`custom-dailynote-${compact}`]: compact};
        const existingAtPath = await this.findDocumentByHPath(notebookId, expanded.path);
        if (existingAtPath) {
            try {
                await this.setDocumentAttrsWithRetry(existingAtPath, dailyAttrs);
            } catch (error) {
                throw new Error(this.t("errDailyMark", {msg: this.errorMessage(error)}));
            }
            return existingAtPath;
        }
        let wanted = "";
        if (binding.templatePath === null) {
            // 跟随笔记本设置：读取该笔记本原生日记模板，但临时文件不写进笔记本配置。
            wanted = normalizeTemplatePath(await this.getNotebookDailyTemplate(notebookId));
        } else {
            wanted = normalizeTemplatePath(binding.templatePath);
        }
        if (wanted) {
            await this.assertWorkspaceTemplate(wanted);
        }
        const request: Record<string, unknown> = {
            notebook: notebookId,
            path: expanded.path,
            markdown: "",
        };
        if (wanted) {
            request.docCreateTemplatePath = wanted;
        }
        const response = await api<string>("/api/filetree/createDocWithMd", request);
        if (!response || response.code !== 0 || typeof response.data !== "string" || !response.data) {
            throw new Error(this.t("errCreate", {msg: response?.msg || this.t("errUnknown")}));
        }
        const docId = response.data;
        try {
            await this.setDocumentAttrsWithRetry(docId, dailyAttrs);
        } catch (error) {
            throw new Error(this.t("errDailyMark", {msg: this.errorMessage(error)}));
        }
        return docId;
    }

    /**
     * 思源原生的 createDailyNote 只读取笔记本自己的 dailyNoteTemplatePath，没有模板参数。
     * 指定了模板的绑定在创建瞬间临时切换该笔记本的模板，完成后（无论成功、失败）立即恢复。
     * 未指定模板（templatePath === null）的绑定直接走原生日记流程，不修改任何笔记本配置。
     */
    private async createDailyNoteForBinding(binding: DiaryBinding, date: string): Promise<string> {
        if (binding.dailyPath) {
            return await this.createCustomPathDailyNote(binding, date);
        }
        const override = binding.templatePath;
        if (override === null) {
            return await this.requestCreateDailyNote(binding, date);
        }

        const wanted = normalizeTemplatePath(override);
        const original = await this.getNotebookDailyTemplate(binding.notebookId);
        const normalizedOriginal = normalizeTemplatePath(original);
        if (normalizedOriginal === wanted) {
            return await this.requestCreateDailyNote(binding, date);
        }

        let docId: string | null = null;
        let creationError: unknown = null;
        let restoreError: unknown = null;
        let mayNeedRestore = true;
        try {
            const applied = await this.setNotebookDailyTemplate(binding.notebookId, wanted);
            if (normalizeTemplatePath(applied) !== wanted) {
                throw new Error(this.t("errTemplateApply"));
            }
            docId = await this.requestCreateDailyNote(binding, date);
        } catch (error) {
            creationError = error;
        }

        if (mayNeedRestore) {
            for (let attempt = 0; attempt < RESTORE_ATTEMPTS; attempt++) {
                try {
                    const restored = await this.setNotebookDailyTemplate(binding.notebookId, original);
                    if (normalizeTemplatePath(restored) === normalizedOriginal) {
                        restoreError = null;
                        break;
                    }
                    restoreError = new Error(this.t("errTemplateRestoreMismatch"));
                } catch (error) {
                    restoreError = error;
                }
                if (attempt + 1 < RESTORE_ATTEMPTS) {
                    await sleep(RESTORE_RETRY_DELAY_MS);
                }
            }
        }

        if (restoreError) {
            console.error(`[${this.name}] failed to restore notebook template setting`, restoreError);
            if (creationError) {
                console.error(`[${this.name}] daily-note creation also failed`, creationError);
            }
            this.notify(this.t("toastTemplateRestoreFailed", {label: this.labelFor(binding)}), 7_000, "error");
            throw new Error(this.t("errTemplateRestore", {msg: this.errorMessage(restoreError)}));
        }
        if (creationError) {
            throw creationError;
        }
        if (!docId) {
            throw new Error(this.t("errUnknown"));
        }
        return docId;
    }

    // ------------------------------------------------------------------ settings UI

    openSetting(): void {
        if (this.dialog) {
            this.dialog.destroy();
            return;
        }
        if (this.backfillDialog) {
            this.backfillDialog.destroy();
        }
        this.dialog = new Dialog({
            title: this.t("dialogTitle"),
            width: "800px",
            content: '<div class="md-settings" data-multi-daily-settings></div>',
            destroyCallback: () => {
                this.dialog = null;
                this.panel = null;
                this.statusElement = null;
                this.activeSettingsTab = "bindings";
                this.expandedBindings.clear();
                this.openSettingsHelp.clear();
            },
        });
        const host = this.dialog.element.querySelector(".md-settings") as HTMLDivElement | null;
        if (!host) {
            console.warn(`[${this.name}] settings host was not created`);
            return;
        }
        this.panel = host;
        this.renderSettings();
        void this.refreshNotebooks(true);
        void this.refreshTemplates(true);
    }

    private async triggerBackfill(request: BackfillRequest): Promise<void> {
        if (this.disposed) {
            return;
        }
        if (this.busy) {
            this.notify(this.t("toastBusy"), 2_200);
            return;
        }
        const date = parseDateKey(request.date);
        if (!date) {
            this.notify(this.t("errDate"), 3_500, "error");
            return;
        }
        const kinds = request.kinds.filter((kind) => this.hasEnabledKind(kind));
        if (kinds.length === 0) {
            this.notify(this.t("toastNoBackfillTargets"), 4_000, "error");
            return;
        }
        this.busy = true;
        try {
            const outcome = await this.openBindings(
                this.enabledBindings(),
                periodStamps(date),
                kinds,
                new Set(kinds),
            );
            const alreadyNames = outcome.already.join("、");
            if (outcome.opened.length > 0) {
                let message = this.t("toastBackfillOpened", {count: outcome.opened.length});
                if (outcome.already.length > 0) {
                    message += "；" + this.t("toastSomeOpen", {names: alreadyNames});
                }
                this.notify(message, 4_200);
            } else if (outcome.already.length > 0) {
                this.notify(this.t("toastAllOpen", {names: alreadyNames}), 3_800);
            }
            if (outcome.failed.length > 0) {
                const detail = outcome.failed.map((failure) => `${failure.label}：${failure.message}`).join("；");
                this.notify(this.t("toastBackfillFailed", {names: detail}), 6_500, "error");
            }
        } catch (error) {
            this.notify(this.t("toastBackfillFailed", {names: this.errorMessage(error)}), 6_500, "error");
        } finally {
            this.finishBusy();
        }
    }

    private targetForKind(kind: PeriodKind, date: Date): string {
        if (kind === "weekly" || (kind === "daily" && isSundayKey(dailyKey(date)))) {
            const stamp = periodStamps(date).weekly;
            return this.t("backfillWeeklyTarget", {title: stamp.title, start: stamp.start, end: stamp.end});
        }
        if (kind === "yearly") {
            const stamp = periodStamps(date).yearly;
            return this.t("backfillYearlyTarget", {title: stamp.title, start: stamp.start, end: stamp.end});
        }
        return dailyKey(date);
    }

    private openBackfillDialog(): void {
        if (this.disposed || this.backfillDialog) {
            return;
        }
        if (this.dialog) {
            this.dialog.destroy();
        }
        this.backfillDialog = new Dialog({
            title: this.t("backfillDialogTitle"),
            width: "600px",
            content: '<div class="md-backfill" data-multi-daily-backfill></div>',
            destroyCallback: () => {
                this.backfillDialog = null;
            },
        });
        const root = this.backfillDialog.element.querySelector(".md-backfill") as HTMLDivElement | null;
        if (!root) {
            console.warn(`[${this.name}] backfill host was not created`);
            this.backfillDialog.destroy();
            return;
        }
        root.replaceChildren();
        root.append(makeElement("div", "md-hint", this.t("backfillHint")));

        const available = (["daily", "weekly", "yearly"] as PeriodKind[])
            .filter((kind) => this.hasEnabledKind(kind));
        if (available.length === 0) {
            root.append(makeElement("div", "md-empty", this.t("toastNoBackfillTargets")));
            const actions = makeElement("div", "md-backfill-actions");
            const openSettings = makeElement(
                "button",
                "b3-button b3-button--outline md-backfill-settings",
                this.t("backfillOpenSettings"),
            );
            openSettings.type = "button";
            openSettings.addEventListener("click", () => {
                this.backfillDialog?.destroy();
                this.openSetting();
            });
            actions.append(openSettings);
            root.append(actions);
            return;
        }

        let selectedKind: PeriodKind = available[0];
        const kindGroup = makeElement("div", "md-backfill-kinds");
        kindGroup.setAttribute("role", "radiogroup");
        kindGroup.setAttribute("aria-label", this.t("backfillKindLabel"));
        const kindButtons = new Map<PeriodKind, HTMLButtonElement>();
        const countForKind = (kind: PeriodKind): number => {
            return this.enabledBindings().filter((binding) => this.bindingHasKind(binding, kind)).length;
        };
        available.forEach((kind) => {
            const button = makeElement("button", "md-kind-option") as HTMLButtonElement;
            button.type = "button";
            button.setAttribute("role", "radio");
            const labelKey = kind === "daily" ? "kindDaily" : kind === "weekly" ? "kindWeekly" : "kindYearly";
            button.append(
                makeElement("span", "md-kind-name", this.t(labelKey)),
                makeElement("span", "md-kind-count", this.t("backfillCount", {count: countForKind(kind)})),
            );
            button.addEventListener("click", () => {
                selectedKind = kind;
                refresh();
            });
            button.addEventListener("keydown", (event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                    return;
                }
                event.preventDefault();
                const offset = event.key === "ArrowRight" ? 1 : -1;
                const nextKind = available[(available.indexOf(kind) + offset + available.length) % available.length];
                selectedKind = nextKind;
                refresh();
                kindButtons.get(nextKind)?.focus();
            });
            kindButtons.set(kind, button);
            kindGroup.append(button);
        });

        const field = makeElement("div", "md-backfill-field");
        const dateLabel = makeElement("label", "md-field-label", this.t("backfillDateLabel"));
        const dateRow = makeElement("div", "md-date-row");
        const dateInput = makeElement("input", "b3-text-field md-date-input") as HTMLInputElement;
        dateInput.type = "date";
        dateInput.min = "1000-01-01";
        dateInput.max = "9999-12-31";
        dateInput.value = dailyKey();
        dateInput.required = true;
        const dateId = `multi-daily-backfill-date-${Date.now()}`;
        dateInput.id = dateId;
        dateLabel.htmlFor = dateId;
        const todayButton = makeElement("button", "b3-button b3-button--text md-date-today", this.t("backfillToday"));
        todayButton.type = "button";
        todayButton.addEventListener("click", () => {
            dateInput.value = dailyKey();
            refresh();
        });
        dateRow.append(dateInput, todayButton);
        field.append(dateLabel, dateRow);

        const summary = makeElement("div", "md-backfill-summary");
        summary.setAttribute("aria-live", "polite");
        const actions = makeElement("div", "md-backfill-actions");
        const cancel = makeElement("button", "b3-button b3-button--text md-backfill-cancel", this.t("cancel"));
        cancel.type = "button";
        cancel.addEventListener("click", () => {
            this.backfillDialog?.destroy();
        });
        const submit = makeElement("button", "b3-button b3-button--outline md-backfill-submit", this.t("backfillSubmit"));
        submit.type = "button";
        submit.addEventListener("click", () => {
            const rawDate = dateInput.value;
            if (!parseDateKey(rawDate)) {
                refresh();
                dateInput.focus();
                return;
            }
            this.backfillDialog?.destroy();
            void this.triggerBackfill({date: rawDate, kinds: [selectedKind]});
        });
        actions.append(cancel, submit);
        root.append(kindGroup, field, summary, actions);

        const refresh = (): void => {
            kindButtons.forEach((button, kind) => {
                const active = kind === selectedKind;
                button.classList.toggle("md-kind-option--active", active);
                button.setAttribute("aria-checked", active ? "true" : "false");
                button.tabIndex = active ? 0 : -1;
            });
            const date = parseDateKey(dateInput.value);
            if (!date) {
                dateInput.setAttribute("aria-invalid", "true");
                summary.classList.add("md-backfill-summary--error");
                summary.textContent = this.t("errDate");
                submit.disabled = true;
                return;
            }
            dateInput.removeAttribute("aria-invalid");
            summary.classList.remove("md-backfill-summary--error");
            summary.textContent = this.t("backfillSummary", {
                target: this.targetForKind(selectedKind, date),
                count: countForKind(selectedKind),
            });
            submit.disabled = false;
        };
        dateInput.addEventListener("input", refresh);
        dateInput.addEventListener("change", refresh);
        refresh();
    }

    private async refreshNotebooks(force = false): Promise<void> {
        if (this.notebooksRequest) {
            await this.notebooksRequest;
            return;
        }
        if (!force && this.notebooksFetchedAt > 0 && Date.now() - this.notebooksFetchedAt < 5_000) {
            return;
        }
        this.notebooksRequest = (async () => {
            try {
                const response = await api<{notebooks?: NotebookInfo[]}>("/api/notebook/lsNotebooks", {});
                if (response.code !== 0) {
                    throw new Error(response.msg || this.t("errNotebooks"));
                }
                this.notebooks = (response.data?.notebooks || []).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
                this.notebooksFetchedAt = Date.now();
            } catch (error) {
                console.warn(`[${this.name}] failed to load notebooks`, error);
            } finally {
                this.notebooksRequest = null;
            }
        })();
        await this.notebooksRequest;
        this.renderSettings();
    }

    private collectWorkspaceTemplates(raw: Array<{relativePath?: string; path?: string}> | undefined): WorkspaceTemplate[] {
        const seen = new Set<string>();
        const templates: WorkspaceTemplate[] = [];
        (raw || []).forEach((item) => {
            const relative = typeof item.relativePath === "string"
                ? item.relativePath.trim().replace(/\\/g, "/").replace(/^\/+/, "")
                : "";
            if (!relative) {
                return;
            }
            // 不向用户暴露插件生成的临时模板。
            if (relative.split("/").some((segment) => segment.startsWith("."))) {
                return;
            }
            const path = normalizeTemplatePath(relative);
            if (seen.has(path)) {
                return;
            }
            seen.add(path);
            templates.push({path, label: relative.replace(/\.md$/i, "")});
        });
        return templates;
    }

    private async refreshTemplates(force = false): Promise<void> {
        if (this.templatesRequest) {
            await this.templatesRequest;
            return;
        }
        if (!force && this.templatesFetchedAt > 0 && Date.now() - this.templatesFetchedAt < TEMPLATE_CACHE_MS) {
            return;
        }
        this.templatesRequest = (async () => {
            try {
                const response = await api<{templates?: Array<{relativePath?: string; path?: string}>}>(
                    "/api/search/searchTemplate",
                    {k: ""},
                );
                if (response.code !== 0) {
                    throw new Error(response.msg || this.t("errTemplates"));
                }
                this.templates = this.collectWorkspaceTemplates(response.data?.templates);
                this.templatesFetchedAt = Date.now();
            } catch (error) {
                console.warn(`[${this.name}] failed to load templates`, error);
            } finally {
                this.templatesRequest = null;
            }
        })();
        await this.templatesRequest;
        this.renderSettings();
    }

    private renderSettings(): void {
        const root = this.panel;
        if (!root) {
            return;
        }
        const previousScrollTop = root.querySelector<HTMLElement>(".md-panels")?.scrollTop ?? 0;
        root.replaceChildren();
        this.statusElement = null;

        root.append(this.buildSettingsTabs());
        const panels = makeElement("div", "md-panels");
        panels.append(
            this.buildSettingsPanel("bindings", this.buildBindingsSection()),
            this.buildSettingsPanel("automation", this.buildOptionsSection()),
        );
        root.append(panels);
        root.append(this.buildFooter());
        const scroller = root.querySelector<HTMLElement>(".md-panels");
        if (scroller) {
            scroller.scrollTop = previousScrollTop;
        }
    }

    private buildSettingsTabs(): HTMLElement {
        const tabs = makeElement("div", "md-settings-tabs");
        tabs.setAttribute("role", "tablist");
        tabs.setAttribute("aria-label", this.t("settingsTabsLabel"));
        const items: Array<{tab: SettingsTab; labelKey: string}> = [
            {tab: "bindings", labelKey: "settingsTabBindings"},
            {tab: "automation", labelKey: "settingsTabAutomation"},
        ];
        const selectTab = (next: SettingsTab, focus: boolean): void => {
            this.activeSettingsTab = next;
            this.renderSettings();
            const scroller = this.panel?.querySelector<HTMLElement>(".md-panels");
            if (scroller) {
                scroller.scrollTop = 0;
            }
            if (focus) {
                this.panel?.querySelectorAll<HTMLButtonElement>(".md-tab").forEach((button) => {
                    if (button.dataset.tab === next) {
                        button.focus();
                    }
                });
            }
        };
        items.forEach(({tab, labelKey}, index) => {
            const active = this.activeSettingsTab === tab;
            const button = makeElement("button", "md-tab" + (active ? " md-tab--active" : "")) as HTMLButtonElement;
            button.type = "button";
            button.id = `multi-daily-tab-${tab}`;
            button.dataset.tab = tab;
            button.setAttribute("role", "tab");
            button.setAttribute("aria-controls", `multi-daily-panel-${tab}`);
            button.setAttribute("aria-selected", active ? "true" : "false");
            button.tabIndex = active ? 0 : -1;
            const icon = makeElement("span", "md-tab-icon");
            icon.setAttribute("aria-hidden", "true");
            icon.innerHTML = tab === "bindings"
                ? '<svg viewBox="0 0 24 24" fill="none"><path d="M6 4.5h12a1.5 1.5 0 0 1 1.5 1.5v13.5H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Zm0 0v13.5M9 9h6M9 12.5h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
                : '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5M12 3.5V12l6 6M12 3.5A8.5 8.5 0 0 1 20.5 12M7.5 11.5l2 2 4.5-4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            button.append(icon, makeElement("span", "md-tab-label", this.t(labelKey)));
            if (tab === "bindings") {
                button.append(makeElement("span", "md-tab-count", String(this.config.bindings.length)));
            }
            button.addEventListener("click", () => {
                if (this.activeSettingsTab !== tab) {
                    selectTab(tab, false);
                }
            });
            button.addEventListener("keydown", (event) => {
                let offset = 0;
                if (event.key === "ArrowRight") {
                    offset = 1;
                } else if (event.key === "ArrowLeft") {
                    offset = -1;
                } else if (event.key === "Home") {
                    offset = -index;
                } else if (event.key === "End") {
                    offset = items.length - 1 - index;
                } else {
                    return;
                }
                event.preventDefault();
                const next = items[(index + offset + items.length) % items.length].tab;
                selectTab(next, true);
            });
            tabs.append(button);
        });
        return tabs;
    }

    private buildSettingsPanel(kind: SettingsTab, content: HTMLElement): HTMLElement {
        const panel = makeElement("div", "md-panel");
        panel.id = `multi-daily-panel-${kind}`;
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", `multi-daily-tab-${kind}`);
        panel.hidden = this.activeSettingsTab !== kind;
        panel.append(content);
        return panel;
    }

    private buildHelpDisclosure(kind: string, summaryText: string, paragraphs: string[]): HTMLElement {
        const details = makeElement("details", "md-help") as HTMLDetailsElement;
        details.open = this.openSettingsHelp.has(kind);
        const summary = makeElement("summary", "md-help-summary", summaryText);
        const body = makeElement("div", "md-help-body");
        paragraphs.forEach((text) => {
            body.append(makeElement("p", "md-help-text", text));
        });
        details.append(summary, body);
        details.addEventListener("toggle", () => {
            if (details.open) {
                this.openSettingsHelp.add(kind);
            } else {
                this.openSettingsHelp.delete(kind);
            }
        });
        return details;
    }

    private buildBindingsSection(): HTMLElement {
        const section = makeElement("section", "md-section");
        section.append(makeElement("div", "md-intro", this.t("bindingsIntro")));

        const list = makeElement("div", "md-bindings");
        if (this.config.bindings.length === 0) {
            list.append(makeElement("div", "md-empty", this.t("emptyBindings")));
        } else {
            this.config.bindings.forEach((binding, index) => {
                list.append(this.buildBindingRow(binding, index));
            });
        }
        section.append(list);

        const addButton = makeElement("button", "b3-button b3-button--outline md-add", this.t("addBinding"));
        addButton.type = "button";
        addButton.addEventListener("click", () => {
            void this.addBinding();
        });
        const toolbar = makeElement("div", "md-list-toolbar");
        toolbar.append(addButton);
        section.append(toolbar);
        section.append(this.buildHelpDisclosure("templates", this.t("settingsHelp"), [
            this.t("settingDesc"),
            this.t("templateHint"),
            this.t("periodTemplateHint"),
            this.t("pathTemplateHint"),
            this.t("periodVariablesHint"),
            this.t("footerNote"),
        ]));
        return section;
    }

    private async addBinding(): Promise<void> {
        if (this.notebooks.length === 0) {
            await this.refreshNotebooks(true);
        }
        const used = new Set(this.config.bindings.map((binding) => binding.notebookId));
        const candidate = this.notebooks.find((notebook) => !used.has(notebook.id));
        const binding: DiaryBinding = {
            id: newBindingId(),
            notebookId: candidate?.id || "",
            alias: "",
            enabled: true,
            templatePath: null,
            dailyPath: "",
            weeklyEnabled: false,
            weeklyTemplatePath: "",
            weeklyPath: "",
            yearlyEnabled: false,
            yearlyTemplatePath: "",
            yearlyPath: "",
        };
        this.config.bindings.push(binding);
        // 一次只展开正在配置的日记本，避免新增条目被上方已展开的内容挤出可视区。
        this.expandedBindings.clear();
        this.expandedBindings.add(binding.id);
        this.clearLastAutoDate();
        this.renderSettings();
        await this.persistConfig();
    }

    private buildBindingRow(binding: DiaryBinding, index: number): HTMLElement {
        const expanded = this.expandedBindings.has(binding.id);
        const templatesId = `multi-daily-templates-${index}`;
        const row = makeElement(
            "div",
            "md-binding" + (binding.enabled ? "" : " md-binding--off") + (expanded ? " md-binding--expanded" : ""),
        );
        const main = makeElement("div", "md-binding-main");

        const order = makeElement("div", "md-order", String(index + 1).padStart(2, "0"));
        main.append(order);

        const enabled = makeElement("input", "md-enabled") as HTMLInputElement;
        enabled.type = "checkbox";
        enabled.checked = binding.enabled;
        enabled.title = this.t("enabledTitle");
        enabled.setAttribute("aria-label", this.t("enabledTitle"));
        enabled.addEventListener("change", () => {
            binding.enabled = enabled.checked;
            row.classList.toggle("md-binding--off", !binding.enabled);
            this.clearLastAutoDate();
            void this.persistConfig();
        });
        main.append(enabled);

        const alias = makeElement("input", "b3-text-field md-alias") as HTMLInputElement;
        alias.type = "text";
        alias.value = binding.alias;
        alias.maxLength = 32;
        alias.placeholder = this.t("aliasPlaceholder");
        alias.setAttribute("aria-label", this.t("aliasPlaceholder"));
        alias.addEventListener("change", () => {
            binding.alias = alias.value.trim();
            alias.value = binding.alias;
            void this.persistConfig();
        });
        main.append(alias);

        const select = makeElement("select", "b3-select md-select") as HTMLSelectElement;
        select.setAttribute("aria-label", this.t("notebookPlaceholder"));
        const placeholder = makeElement("option", "", this.t("notebookPlaceholder"));
        placeholder.value = "";
        select.append(placeholder);
        let found = false;
        this.notebooks.forEach((notebook) => {
            const option = makeElement("option", "", notebook.name);
            option.value = notebook.id;
            if (notebook.id === binding.notebookId) {
                option.selected = true;
                found = true;
            }
            select.append(option);
        });
        if (binding.notebookId && !found) {
            const missing = makeElement("option", "", `${binding.notebookId} ${this.t("notebookMissing")}`);
            missing.value = binding.notebookId;
            missing.selected = true;
            select.append(missing);
        }
        select.addEventListener("change", () => {
            const next = select.value;
            if (next && this.config.bindings.some((other) => other.id !== binding.id && other.notebookId === next)) {
                this.notify(this.t("errDuplicateNotebook"), 3_200, "error");
                select.value = binding.notebookId;
                return;
            }
            binding.notebookId = next;
            this.clearLastAutoDate();
            void this.persistConfig();
        });
        main.append(select);

        const actions = makeElement("div", "md-row-actions");
        const templateToggle = makeElement("button", "b3-button b3-button--text md-template-toggle") as HTMLButtonElement;
        templateToggle.type = "button";
        templateToggle.dataset.binding = binding.id;
        templateToggle.title = this.t(expanded ? "templatesCollapse" : "templatesConfigure");
        templateToggle.setAttribute("aria-expanded", expanded ? "true" : "false");
        templateToggle.setAttribute("aria-controls", templatesId);
        templateToggle.append(makeElement("span", "md-toggle-label", this.t(expanded ? "templatesCollapse" : "templatesConfigure")));
        const chevron = makeElement("span", "md-toggle-chevron");
        chevron.setAttribute("aria-hidden", "true");
        templateToggle.append(chevron);
        templateToggle.addEventListener("click", () => {
            if (this.expandedBindings.has(binding.id)) {
                this.expandedBindings.delete(binding.id);
            } else {
                this.expandedBindings.clear();
                this.expandedBindings.add(binding.id);
            }
            this.renderSettings();
            this.panel?.querySelectorAll<HTMLButtonElement>(".md-template-toggle").forEach((button) => {
                if (button.dataset.binding === binding.id) {
                    button.focus();
                }
            });
        });
        const up = makeElement("button", "b3-button b3-button--text md-icon-btn", "↑") as HTMLButtonElement;
        up.type = "button";
        up.title = this.t("moveUp");
        up.setAttribute("aria-label", this.t("moveUp"));
        up.disabled = index === 0;
        up.addEventListener("click", () => {
            this.moveBinding(index, -1);
        });
        const down = makeElement("button", "b3-button b3-button--text md-icon-btn", "↓") as HTMLButtonElement;
        down.type = "button";
        down.title = this.t("moveDown");
        down.setAttribute("aria-label", this.t("moveDown"));
        down.disabled = index === this.config.bindings.length - 1;
        down.addEventListener("click", () => {
            this.moveBinding(index, 1);
        });
        const remove = makeElement("button", "b3-button b3-button--text md-remove", this.t("remove")) as HTMLButtonElement;
        remove.type = "button";
        remove.addEventListener("click", () => {
            this.expandedBindings.delete(binding.id);
            this.config.bindings.splice(index, 1);
            this.clearLastAutoDate();
            this.renderSettings();
            void this.persistConfig();
        });
        actions.append(templateToggle, up, down, remove);
        main.append(actions);
        row.append(main);

        if (expanded) {
            const body = makeElement("div", "md-template-body");
            body.id = templatesId;
            body.append(
                this.buildPeriodTemplateRow(binding, "daily"),
                this.buildPeriodTemplateRow(binding, "weekly"),
                this.buildPeriodTemplateRow(binding, "yearly"),
            );
            row.append(body);
        } else {
            row.append(this.buildTemplateSummary(binding));
        }
        return row;
    }

    private buildTemplateSummary(binding: DiaryBinding): HTMLElement {
        const summary = makeElement("div", "md-template-summary");
        summary.setAttribute("aria-label", this.t("templateSummaryLabel"));
        const templateName = (path: string): string => {
            const known = this.templates.find((template) => template.path === path);
            return known ? known.label : path.replace(/^\//, "").replace(/\.md$/i, "");
        };
        const addChip = (label: string, value: string, muted: boolean): void => {
            const chip = makeElement("span", "md-summary-chip" + (muted ? " md-summary-chip--muted" : ""));
            chip.title = `${label} · ${value}`;
            chip.append(
                makeElement("span", "md-summary-label", label),
                makeElement("span", "md-summary-value", value),
            );
            summary.append(chip);
        };

        let dailyValue = this.t("templateInheritShort");
        if (binding.templatePath === "") {
            dailyValue = this.t("templateNoneShort");
        } else if (typeof binding.templatePath === "string") {
            dailyValue = templateName(normalizeTemplatePath(binding.templatePath));
        }
        addChip(this.t("kindDaily"), dailyValue, false);
        if (binding.dailyPath) {
            addChip(this.t("dailyPathLabel"), binding.dailyPath, false);
        }
        addChip(
            this.t("kindWeekly"),
            binding.weeklyEnabled
                ? (binding.weeklyTemplatePath ? templateName(binding.weeklyTemplatePath) : this.t("templateNoneShort"))
                : this.t("periodNotEnabled"),
            !binding.weeklyEnabled,
        );
        if (binding.weeklyPath) {
            addChip(this.t("weeklyPathLabel"), binding.weeklyPath, false);
        }
        addChip(
            this.t("kindYearly"),
            binding.yearlyEnabled
                ? (binding.yearlyTemplatePath ? templateName(binding.yearlyTemplatePath) : this.t("templateNoneShort"))
                : this.t("periodNotEnabled"),
            !binding.yearlyEnabled,
        );
        if (binding.yearlyPath) {
            addChip(this.t("yearlyPathLabel"), binding.yearlyPath, false);
        }
        return summary;
    }

    private buildPeriodTemplateRow(binding: DiaryBinding, kind: PeriodKind): HTMLElement {
        const isDaily = kind === "daily";
        const row = makeElement("div", "md-template-row" + (isDaily ? " md-template-row--daily" : " md-period-row"));
        if (!isDaily) {
            const enabledKey = kind === "weekly" ? "weeklyEnabled" : "yearlyEnabled";
            row.classList.toggle("md-period-row--off", !binding[enabledKey]);
            const toggle = makeElement("label", "md-period-toggle");
            const checkbox = makeElement("input", "md-checkbox") as HTMLInputElement;
            checkbox.type = "checkbox";
            checkbox.checked = binding[enabledKey];
            checkbox.setAttribute("aria-label", this.t(kind === "weekly" ? "weeklyToggle" : "yearlyToggle"));
            checkbox.addEventListener("change", () => {
                binding[enabledKey] = checkbox.checked;
                row.classList.toggle("md-period-row--off", !checkbox.checked);
                this.clearLastAutoDate();
                void this.persistConfig();
            });
            toggle.append(
                checkbox,
                makeElement("span", "", this.t(kind === "weekly" ? "weeklyToggle" : "yearlyToggle")),
            );
            row.append(toggle);
        }

        const labelText = isDaily
            ? this.t("templateLabel")
            : this.t(kind === "weekly" ? "weeklyTemplateLabel" : "yearlyTemplateLabel");
        const label = makeElement("span", "md-template-label", labelText);
        const templateSelect = makeElement("select", "b3-select md-template-select") as HTMLSelectElement;
        templateSelect.setAttribute("aria-label", labelText);
        templateSelect.title = isDaily ? this.t("templateHint") : this.t("periodTemplateHint");
        const addTemplateOption = (value: string, text: string): void => {
            const option = makeElement("option", "", text);
            option.value = value;
            templateSelect.append(option);
        };

        if (isDaily) {
            addTemplateOption(TEMPLATE_INHERIT, this.t("templateInherit"));
            addTemplateOption(TEMPLATE_NONE, this.t("templateNone"));
        } else {
            addTemplateOption("", this.t(kind === "weekly" ? "weeklyTemplateNone" : "yearlyTemplateNone"));
        }
        this.templates.forEach((template) => {
            addTemplateOption(template.path, template.label);
        });

        let selectedTemplate = "";
        if (isDaily) {
            selectedTemplate = TEMPLATE_INHERIT;
            if (binding.templatePath === "") {
                selectedTemplate = TEMPLATE_NONE;
            } else if (typeof binding.templatePath === "string") {
                selectedTemplate = normalizeTemplatePath(binding.templatePath);
            }
        } else {
            selectedTemplate = normalizeTemplatePath(
                kind === "weekly" ? binding.weeklyTemplatePath : binding.yearlyTemplatePath,
            );
        }
        if (
            selectedTemplate !== TEMPLATE_INHERIT &&
            selectedTemplate !== TEMPLATE_NONE &&
            selectedTemplate !== "" &&
            !this.templates.some((template) => template.path === selectedTemplate)
        ) {
            const missingLabel = selectedTemplate.replace(/^\//, "").replace(/\.md$/i, "");
            addTemplateOption(selectedTemplate, `${missingLabel} ${this.t("templateMissing")}`);
        }
        templateSelect.value = selectedTemplate;
        templateSelect.addEventListener("change", () => {
            const next = templateSelect.value;
            if (isDaily) {
                if (next === TEMPLATE_INHERIT) {
                    binding.templatePath = null;
                } else if (next === TEMPLATE_NONE) {
                    binding.templatePath = "";
                } else {
                    binding.templatePath = normalizeTemplatePath(next);
                }
            } else if (kind === "weekly") {
                binding.weeklyTemplatePath = next ? normalizeTemplatePath(next) : "";
            } else {
                binding.yearlyTemplatePath = next ? normalizeTemplatePath(next) : "";
            }
            void this.persistConfig();
        });

        const stamps = periodStamps();
        const pathField = kind === "daily" ? "dailyPath" : kind === "weekly" ? "weeklyPath" : "yearlyPath";
        const pathLabelKey = kind === "daily" ? "dailyPathLabel" : kind === "weekly" ? "weeklyPathLabel" : "yearlyPathLabel";
        const pathPlaceholderKey = kind === "daily"
            ? "dailyPathPlaceholder"
            : kind === "weekly" ? "weeklyPathPlaceholder" : "yearlyPathPlaceholder";
        const pathEmptyKey = kind === "daily"
            ? "dailyPathHintEmpty"
            : kind === "weekly" ? "weeklyPathHintEmpty" : "yearlyPathHintEmpty";
        const pathTitleKey = kind === "daily"
            ? "dailyPathHint"
            : kind === "weekly" ? "weeklyPathHint" : "yearlyPathHint";
        const expandPath = (value: string): ExpandedDocPath => {
            if (kind === "daily") {
                return this.expandDailyPath(value, stamps.daily);
            }
            if (kind === "weekly") {
                return this.expandWeeklyPath(value, stamps.weekly);
            }
            return this.expandYearlyPath(value, stamps.yearly);
        };
        const pathRow = makeElement("div", "md-path-row");
        const pathLabel = makeElement("span", "md-template-label md-path-label", this.t(pathLabelKey));
        const pathInput = makeElement("input", "b3-text-field md-path-input") as HTMLInputElement;
        pathInput.type = "text";
        pathInput.value = binding[pathField];
        pathInput.placeholder = this.t(pathPlaceholderKey);
        pathInput.spellcheck = false;
        pathInput.autocomplete = "off";
        pathInput.maxLength = 512;
        pathInput.setAttribute("aria-label", this.t(pathLabelKey));
        pathInput.title = this.t(pathTitleKey);
        const pathHint = makeElement("div", "md-path-hint");
        const updatePathHint = (value: string): void => {
            const normalized = normalizeDocPathTemplate(value);
            pathHint.classList.remove("md-path-hint--error");
            if (!normalized) {
                pathHint.textContent = this.t(pathEmptyKey);
                return;
            }
            try {
                const expanded = expandPath(normalized);
                pathHint.textContent = this.t("pathPreview", {path: expanded.path, title: expanded.title});
            } catch (error) {
                pathHint.classList.add("md-path-hint--error");
                pathHint.textContent = this.errorMessage(error);
            }
        };
        updatePathHint(binding[pathField]);
        pathInput.addEventListener("input", () => updatePathHint(pathInput.value));
        pathInput.addEventListener("change", () => {
            const normalized = normalizeDocPathTemplate(pathInput.value);
            if (normalized) {
                try {
                    expandPath(normalized);
                } catch (error) {
                    this.notify(this.errorMessage(error), 4_200, "error");
                    pathInput.value = binding[pathField];
                    updatePathHint(binding[pathField]);
                    return;
                }
            }
            pathInput.value = normalized;
            if (binding[pathField] === normalized) {
                updatePathHint(normalized);
                return;
            }
            binding[pathField] = normalized;
            updatePathHint(normalized);
            void this.persistConfig();
        });
        pathRow.append(pathLabel, pathInput, pathHint);
        row.append(label, templateSelect, pathRow);
        return row;
    }

    private moveBinding(index: number, delta: number): void {
        const nextIndex = index + delta;
        if (nextIndex < 0 || nextIndex >= this.config.bindings.length) {
            return;
        }
        const bindings = this.config.bindings;
        [bindings[index], bindings[nextIndex]] = [bindings[nextIndex], bindings[index]];
        this.clearLastAutoDate();
        this.renderSettings();
        void this.persistConfig();
    }

    private buildOptionsSection(): HTMLElement {
        const section = makeElement("section", "md-section");
        section.append(makeElement("div", "md-intro", this.t("autoIntro")));

        const triggers: AutoTrigger[] = ["startup", "rollover"];
        const triggerLabel = (trigger: AutoTrigger): string => {
            return this.t(trigger === "startup" ? "autoTriggerStartup" : "autoTriggerRollover");
        };
        const rules = makeElement("div", "md-auto-rules");
        const header = makeElement("div", "md-auto-row md-auto-head");
        header.append(
            makeElement("span", "", this.t("autoKindColumn")),
            ...triggers.map((trigger) => makeElement("span", "", triggerLabel(trigger))),
        );
        rules.append(header);
        const kinds: Array<{kind: PeriodKind; labelKey: string}> = [
            {kind: "daily", labelKey: "kindDaily"},
            {kind: "weekly", labelKey: "kindWeekly"},
            {kind: "yearly", labelKey: "kindYearly"},
        ];
        kinds.forEach(({kind, labelKey}) => {
            const row = makeElement("div", "md-auto-row");
            row.classList.toggle("md-auto-row--off", !this.hasEnabledKind(kind));
            const label = this.t(labelKey);
            row.append(makeElement("span", "md-auto-kind", label));
            triggers.forEach((trigger) => {
                const select = makeElement("select", "b3-select md-auto-select") as HTMLSelectElement;
                select.setAttribute("aria-label", `${label} · ${triggerLabel(trigger)}`);
                const choices: Array<{value: AutoAction; labelKey: string}> = [
                    {value: "off", labelKey: "autoActionOff"},
                    {value: "silent", labelKey: "autoActionSilent"},
                    {value: "open", labelKey: "autoActionOpen"},
                ];
                choices.forEach(({value, labelKey: choiceKey}) => {
                    const option = makeElement("option", "", this.t(choiceKey));
                    option.value = value;
                    if (this.config.autoRules[kind][trigger] === value) {
                        option.selected = true;
                    }
                    select.append(option);
                });
                select.addEventListener("change", () => {
                    const value = select.value;
                    if (!isAutoAction(value)) {
                        return;
                    }
                    this.config.autoRules[kind][trigger] = value;
                    this.clearLastAutoDate();
                    this.updateStatusLine();
                    void this.persistConfig();
                });
                row.append(select);
            });
            rules.append(row);
        });
        section.append(rules);
        section.append(this.buildHelpDisclosure("automation", this.t("autoRulesHelp"), [
            this.t("autoRulesNote"),
        ]));
        return section;
    }

    private buildFooter(): HTMLElement {
        const footer = makeElement("div", "md-footer");
        const statusRow = makeElement("div", "md-footer-status");
        const status = makeElement("div", "md-status");
        this.statusElement = status;
        this.updateStatusLine();
        const reset = makeElement("button", "b3-button b3-button--text md-reset", this.t("resetToday"));
        reset.type = "button";
        reset.addEventListener("click", () => {
            this.clearLastAutoDate();
            this.updateStatusLine();
            this.notify(this.t("toastReset"), 2_500);
        });
        statusRow.append(status, reset);
        footer.append(statusRow);

        const actions = makeElement("div", "md-footer-actions");
        const openNow = makeElement("button", "b3-button b3-button--outline md-open-now");
        openNow.setAttribute("type", "button");
        openNow.append(this.makeButtonIcon("calendar"), makeElement("span", "", this.t("openNow")));
        openNow.addEventListener("click", () => {
            void this.triggerOpen("manual");
        });
        const backfill = makeElement("button", "b3-button b3-button--outline md-backfill-open");
        backfill.setAttribute("type", "button");
        backfill.append(this.makeButtonIcon("backfill"), makeElement("span", "", this.t("backfillOpen")));
        backfill.addEventListener("click", () => {
            this.openBackfillDialog();
        });
        actions.append(openNow, backfill);
        footer.append(actions);
        return footer;
    }

    private makeButtonIcon(kind: "calendar" | "backfill"): SVGElement {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", "16");
        svg.setAttribute("height", "16");
        svg.setAttribute("aria-hidden", "true");
        svg.classList.add("md-btn-icon");
        if (kind === "calendar") {
            svg.innerHTML = '<path d="M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="m8 14 2.2 2.2L16 10.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
        } else {
            svg.innerHTML = '<path d="M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 11.5v5M9.5 14h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>';
        }
        return svg;
    }

    private updateAutoRuleAvailability(): void {
        const rows = this.panel?.querySelectorAll<HTMLElement>(".md-auto-row:not(.md-auto-head)");
        if (!rows) {
            return;
        }
        const kinds: PeriodKind[] = ["daily", "weekly", "yearly"];
        kinds.forEach((kind, index) => {
            rows[index]?.classList.toggle("md-auto-row--off", !this.hasEnabledKind(kind));
        });
    }

    private updateStatusLine(): void {
        if (!this.statusElement) {
            return;
        }
        const records: string[] = [];
        const kinds: Array<{kind: PeriodKind; labelKey: string}> = [
            {kind: "daily", labelKey: "kindDaily"},
            {kind: "weekly", labelKey: "kindWeekly"},
            {kind: "yearly", labelKey: "kindYearly"},
        ];
        kinds.forEach(({kind, labelKey}) => {
            const stamp = this.getLastAutoStamp(kind);
            if (stamp) {
                records.push(`${this.t(labelKey)} ${stamp}`);
            }
        });
        this.statusElement.textContent = records.length > 0
            ? this.t("statusDate", {records: records.join(" · ")})
            : this.t("statusNever");
        this.statusElement.classList.toggle("md-status--done", records.length > 0);
    }
}
