export type PeriodKind = "daily" | "weekly" | "yearly";

export interface WeeklyStamp {
    isoYear: number;
    week: number;
    key: string;
    title: string;
    /** 旧版本固定保存到「/周记/ISO 年份/周标题」的路径，仅用于无损迁移已有周记。 */
    legacyPath: string;
    /** 本周周一的本地日期，格式 YYYY-MM-DD。 */
    start: string;
    /** 本周周日的本地日期，格式 YYYY-MM-DD。 */
    end: string;
}

export interface YearlyStamp {
    year: number;
    key: string;
    title: string;
    path: string;
    /** 本年第一天的本地日期，格式 YYYY-MM-DD。 */
    start: string;
    /** 本年最后一天的本地日期，格式 YYYY-MM-DD。 */
    end: string;
}

export interface PeriodStamps {
    daily: string;
    weekly: WeeklyStamp;
    yearly: YearlyStamp;
}

export const WEEKLY_ROOT = "/周记";
export const YEARLY_ROOT = "/年记";

export const pad2 = (value: number): string => String(value).padStart(2, "0");

/**
 * 周记与周日日记放在同一父目录，用周标题代替日期叶子。
 * 父目录完全取自该日记本的原生预览，所以自定义的年份、月份层级和跨月跨年位置都能沿用。
 */
export const weeklyPathForSunday = (dailyHPath: string, title: string): string => {
    const normalized = dailyHPath.trim().replace(/\\/g, "/");
    if (!normalized.startsWith("/") || !title.trim() || title.includes("/")) {
        throw new Error("Invalid native daily-note path or weekly title");
    }
    const segments = normalized.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
        throw new Error("Invalid native daily-note path");
    }
    segments.pop();
    return `/${[...segments, title].join("/")}`;
};

export const dailyKey = (date: Date = new Date()): string => {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

/**
 * 只接受真实的本地日历日期，避免 `new Date("2026-02-30")` 被自动顺延到三月。
 */
export const parseDateKey = (value: string): Date | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
        return null;
    }
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return null;
    }
    return date;
};

/** 周日是周记代替日记的唯一日期；使用本地日历判断，不依赖 UTC。 */
export const isSundayKey = (value: string): boolean => {
    const date = parseDateKey(value);
    return date !== null && date.getDay() === 0;
};

/**
 * 返回某个周期流程实际要处理的笔记种类。
 * 周日的「日记」不再创建原生周日日记，而是改为处理同一日期所在的周记；
 * 周一至周六以及周记、年记保持原样。
 */
export const effectivePeriodKind = (kind: PeriodKind, dateKeyValue: string): PeriodKind => {
    return kind === "daily" && isSundayKey(dateKeyValue) ? "weekly" : kind;
};

/**
 * ISO 8601 周以周一为开始、周日为结束，含当年第一个周四的周为第 1 周。
 * 跨年那几天使用周四所在的年份，因此可能属于上一年的最后一周或下一年的第 1 周。
 */
export const isoWeekStamp = (date: Date = new Date()): WeeklyStamp => {
    const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const isoDay = thursday.getUTCDay() || 7;
    thursday.setUTCDate(thursday.getUTCDate() + 4 - isoDay);
    const isoYear = thursday.getUTCFullYear();
    const yearStart = Date.UTC(isoYear, 0, 1);
    const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
    const title = `${isoYear}年第${week}周`;
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    const mondayIsoDay = monday.getDay() || 7;
    monday.setDate(monday.getDate() - mondayIsoDay + 1);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 12);
    sunday.setDate(sunday.getDate() + 6);
    return {
        isoYear,
        week,
        key: `${isoYear}-W${pad2(week)}`,
        title,
        legacyPath: `${WEEKLY_ROOT}/${isoYear}/${title}`,
        start: dailyKey(monday),
        end: dailyKey(sunday),
    };
};

export const yearlyStamp = (date: Date = new Date()): YearlyStamp => {
    const year = date.getFullYear();
    const title = `${year}年`;
    return {
        year,
        key: String(year),
        title,
        path: `${YEARLY_ROOT}/${title}`,
        start: `${year}-01-01`,
        end: `${year}-12-31`,
    };
};

export const periodStamps = (date: Date = new Date()): PeriodStamps => {
    return {
        daily: dailyKey(date),
        weekly: isoWeekStamp(date),
        yearly: yearlyStamp(date),
    };
};

/**
 * 周记和年记模板可用的周期变量。变量只描述所选周期，不读取当前系统时间，
 * 因此补记过去或预先打开未来周期时也能得到对应日期。
 */
export const periodTemplateVariables = (
    kind: "weekly" | "yearly",
    stamp: WeeklyStamp | YearlyStamp,
): Record<string, string> => {
    if (kind === "weekly") {
        const weekly = stamp as WeeklyStamp;
        return {
            periodTitle: weekly.title,
            noteTitle: weekly.title,
            periodStart: weekly.start,
            periodEnd: weekly.end,
            periodKey: weekly.key,
            year: String(weekly.isoYear),
            isoYear: String(weekly.isoYear),
            week: String(weekly.week),
            weekNumber: String(weekly.week),
            weekPadded: pad2(weekly.week),
            weekTitle: weekly.title,
            weekStart: weekly.start,
            weekEnd: weekly.end,
            weekKey: weekly.key,
        };
    }
    const yearly = stamp as YearlyStamp;
    return {
        periodTitle: yearly.title,
        noteTitle: yearly.title,
        periodStart: yearly.start,
        periodEnd: yearly.end,
        periodKey: yearly.key,
        year: String(yearly.year),
        yearTitle: yearly.title,
        yearStart: yearly.start,
        yearEnd: yearly.end,
    };
};

/**
 * 只替换插件明确支持的变量；其他原生模板表达式和未知变量保持原样，继续交给思源渲染。
 */
export const expandPeriodTemplate = (
    source: string,
    variables: Record<string, string>,
): {content: string; changed: boolean} => {
    // 模板管理接口读出的 UTF-8 文本可能带文件头；重写临时模板时去掉它，
    // 否则内核会把紧随其后的标题当作普通段落。
    const plainSource = source.replace(/^\uFEFF/, "");
    const content = plainSource.replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (match, name: string) => {
        return Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : match;
    });
    return {content, changed: content !== plainSource};
};

export type DocPathErrorCode = "empty-template" | "unknown-variable" | "empty-segment" | "invalid-segment";

export class DocPathTemplateError extends Error {
    readonly code: DocPathErrorCode;
    readonly detail: string;

    constructor(code: DocPathErrorCode, detail: string) {
        super(detail ? `Invalid document path template (${code}): ${detail}` : `Invalid document path template (${code})`);
        this.name = "DocPathTemplateError";
        this.code = code;
        this.detail = detail;
    }
}

export interface ExpandedDocPath {
    /** 以 / 开头的完整历史路径。 */
    path: string;
    /** 路径最后一段，也就是 createDocWithMd 生成的文档标题。 */
    title: string;
    /** 文档所在父目录的历史路径；直接位于笔记本根目录时为 /。 */
    parent: string;
    segments: string[];
}

/** 只做格式归一：去掉首尾空白、统一斜杠并补齐开头的 /；空路径或仅 / 视为未设置。 */
export const normalizeDocPathTemplate = (value: string): string => {
    const text = value.trim().replace(/\\/g, "/");
    if (!text || text === "/") {
        return "";
    }
    return text.startsWith("/") ? text : `/${text}`;
};

export const leafTitleOfHPath = (hpath: string): string => {
    const segments = hpath.split("/").filter((segment) => segment.length > 0);
    return segments.length > 0 ? segments[segments.length - 1] : "";
};

export const parentHPathOf = (hpath: string): string => {
    const segments = hpath.split("/").filter((segment) => segment.length > 0);
    segments.pop();
    return segments.length > 0 ? `/${segments.join("/")}` : "/";
};

/** 日记路径模板可用的日期变量；按目标日期计算，而不是系统当前时间。 */
export const dailyPathVariables = (dateKeyValue: string): Record<string, string> | null => {
    const date = parseDateKey(dateKeyValue);
    if (!date) {
        return null;
    }
    const year = String(date.getFullYear());
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    return {
        date: dateKeyValue,
        year,
        month,
        day,
        title: dateKeyValue,
        noteTitle: dateKeyValue,
    };
};

/** 周记、年记路径模板可用的周期变量；与模板正文共用同一套变量，并额外提供 title。 */
export const periodPathVariables = (
    kind: "weekly" | "yearly",
    stamp: WeeklyStamp | YearlyStamp,
): Record<string, string> => {
    return {...periodTemplateVariables(kind, stamp), title: stamp.title};
};

const PATH_VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * 展开完整的文档路径模板。路径最后一段就是文档标题；未知变量、空的路径段和
 * . / .. 都会被拒绝，避免悄悄把文档写进意外的位置。
 */
export const expandDocPathTemplate = (template: string, variables: Record<string, string>): ExpandedDocPath => {
    const normalized = normalizeDocPathTemplate(template);
    if (!normalized) {
        throw new DocPathTemplateError("empty-template", "");
    }
    const expanded = normalized.replace(/\{\{([^{}]*)\}\}/g, (_match, rawName: string) => {
        const name = rawName.trim();
        if (!PATH_VARIABLE_NAME.test(name) || !Object.prototype.hasOwnProperty.call(variables, name)) {
            throw new DocPathTemplateError("unknown-variable", name || _match.trim());
        }
        return variables[name];
    });
    if (/[\u0000-\u001f\u007f]/.test(expanded)) {
        throw new DocPathTemplateError("invalid-segment", "control character");
    }
    const rawSegments = expanded.slice(1).split("/");
    const segments: string[] = [];
    for (const raw of rawSegments) {
        const segment = raw.trim();
        if (!segment) {
            throw new DocPathTemplateError("empty-segment", "");
        }
        if (segment === "." || segment === "..") {
            throw new DocPathTemplateError("invalid-segment", segment);
        }
        segments.push(segment);
    }
    if (segments.length === 0) {
        throw new DocPathTemplateError("empty-template", "");
    }
    return {
        path: `/${segments.join("/")}`,
        title: segments[segments.length - 1],
        parent: segments.length > 1 ? `/${segments.slice(0, -1).join("/")}` : "/",
        segments,
    };
};
