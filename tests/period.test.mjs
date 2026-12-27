import assert from "node:assert/strict";
import test from "node:test";

import {
    dailyKey,
    dailyPathVariables,
    DocPathTemplateError,
    effectivePeriodKind,
    expandDocPathTemplate,
    expandPeriodTemplate,
    isSundayKey,
    isoWeekStamp,
    leafTitleOfHPath,
    normalizeDocPathTemplate,
    parentHPathOf,
    parseDateKey,
    periodPathVariables,
    periodStamps,
    periodTemplateVariables,
    weeklyPathForSunday,
    yearlyStamp,
} from "../src/period.ts";

const localDate = (year, month, day) => new Date(year, month - 1, day, 12);

test("parseDateKey 只接受真实的本地日历日期", () => {
    const leapDay = parseDateKey("2024-02-29");
    assert.ok(leapDay);
    assert.equal(leapDay.getFullYear(), 2024);
    assert.equal(leapDay.getMonth(), 1);
    assert.equal(leapDay.getDate(), 29);
    assert.equal(dailyKey(leapDay), "2024-02-29");

    for (const invalid of ["", "2026-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10", "0999-12-31", "2026-1-1", "2026/01/01"]) {
        assert.equal(parseDateKey(invalid), null, invalid);
    }
});

test("ISO 周跨年时使用周四所在的 ISO 年份，并给出周一和周日", () => {
    const cases = [
        ["2026-01-01", "2026-W01", "2026年第1周", "2025-12-29", "2026-01-04"],
        ["2021-01-01", "2020-W53", "2020年第53周", "2020-12-28", "2021-01-03"],
        ["2024-12-30", "2025-W01", "2025年第1周", "2024-12-30", "2025-01-05"],
        ["2016-01-03", "2015-W53", "2015年第53周", "2015-12-28", "2016-01-03"],
        ["2026-12-19", "2026-W51", "2026年第51周", "2026-12-14", "2026-12-20"],
    ];
    for (const [input, key, title, start, end] of cases) {
        const stamp = isoWeekStamp(parseDateKey(input));
        assert.equal(stamp.key, key, input);
        assert.equal(stamp.title, title, input);
        assert.equal(stamp.start, start, input);
        assert.equal(stamp.end, end, input);
        assert.equal(stamp.legacyPath, `/周记/${stamp.isoYear}/${title}`, input);
    }
});

test("周记沿用周日原生日记的父目录，并把日期叶子换成周标题", () => {
    assert.equal(
        weeklyPathForSunday("/日记/2026/12/2026-12-20", "2026年第51周"),
        "/日记/2026/12/2026年第51周",
    );
    assert.equal(weeklyPathForSunday("/2026-12-20", "2026年第51周"), "/2026年第51周");
    assert.equal(
        weeklyPathForSunday("/生活/日记/2026/12/2026-12-20/", "2026年第51周"),
        "/生活/日记/2026/12/2026年第51周",
    );
    // ISO 周所属年份和周日的公历年份可以不同，父目录必须跟随实际周日的原生预览。
    const yearBoundary = isoWeekStamp(parseDateKey("2020-12-31"));
    assert.equal(yearBoundary.title, "2020年第53周");
    assert.equal(yearBoundary.end, "2021-01-03");
    assert.equal(
        weeklyPathForSunday("/日记/2021/01/2021-01-03", yearBoundary.title),
        "/日记/2021/01/2020年第53周",
    );
    assert.equal(weeklyPathForSunday("/日记/2027/01/2027-01-03", "2026年第53周"), "/日记/2027/01/2026年第53周");
});

test("周记路径拒绝无效的原生预览，避免写回错误位置", () => {
    for (const [path, title] of [
        ["", "2026年第51周"],
        ["/", "2026年第51周"],
        ["日记/2026-12-20", "2026年第51周"],
        ["/日记/../2026-12-20", "2026年第51周"],
        ["/日记/./2026-12-20", "2026年第51周"],
        ["/日记/2026-12-20", ""],
        ["/日记/2026-12-20", "2026/第51周"],
    ]) {
        assert.throws(() => weeklyPathForSunday(path, title), `${path} ${title}`);
    }
});

test("同一 ISO 周内任取日期都定位到同一篇周记", () => {
    const expected = isoWeekStamp(localDate(2026, 12, 17));
    for (const day of [14, 15, 16, 17, 18, 19, 20]) {
        assert.deepEqual(isoWeekStamp(localDate(2026, 12, day)), expected);
    }
});

test("按本地日历识别周日，非法日期不算周日", () => {
    assert.equal(isSundayKey("2026-12-20"), true);
    assert.equal(isSundayKey("2026-12-19"), false);
    assert.equal(isSundayKey("2026-12-21"), false);
    assert.equal(isSundayKey("2027-01-03"), true);
    assert.equal(isSundayKey("2026-02-29"), false);
    assert.equal(isSundayKey(""), false);
});

test("周日只有日记流程改为周记，周一到周六以及周记、年记不变", () => {
    for (const day of ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]) {
        assert.equal(effectivePeriodKind("daily", day), "daily", day);
    }
    assert.equal(effectivePeriodKind("daily", "2026-12-20"), "weekly");
    assert.equal(effectivePeriodKind("weekly", "2026-12-20"), "weekly");
    assert.equal(effectivePeriodKind("yearly", "2026-12-20"), "yearly");
    assert.equal(effectivePeriodKind("daily", "2026-12-24"), "daily");
    assert.equal(effectivePeriodKind("weekly", "2026-12-24"), "weekly");
    assert.equal(effectivePeriodKind("yearly", "2026-12-24"), "yearly");
});

test("跨年第53周的周日由周记替代，并仍按实际周日的父目录归位", () => {
    const sunday = "2027-01-03";
    assert.equal(isSundayKey(sunday), true);
    assert.equal(effectivePeriodKind("daily", sunday), "weekly");
    const stamp = isoWeekStamp(parseDateKey(sunday));
    assert.equal(stamp.key, "2026-W53");
    assert.equal(stamp.title, "2026年第53周");
    assert.equal(stamp.start, "2026-12-28");
    assert.equal(stamp.end, sunday);
    assert.equal(
        weeklyPathForSunday("/日记/2027/01/2027-01-03", stamp.title),
        "/日记/2027/01/2026年第53周",
    );
    assert.equal(weeklyPathForSunday("/2027-01-03", stamp.title), "/2026年第53周");
});

test("年记使用公历年份并给出一月一日和十二月三十一日", () => {
    assert.deepEqual(yearlyStamp(localDate(2026, 1, 1)), {
        year: 2026,
        key: "2026",
        title: "2026年",
        path: "/年记/2026年",
        start: "2026-01-01",
        end: "2026-12-31",
    });
    assert.equal(yearlyStamp(localDate(2024, 2, 29)).year, 2024);
    assert.equal(yearlyStamp(localDate(2015, 1, 3)).year, 2015);
});

test("周期变量描述所选周或年，而不是系统当前日期", () => {
    const weekly = periodStamps(localDate(2021, 1, 1)).weekly;
    assert.deepEqual(periodTemplateVariables("weekly", weekly), {
        periodTitle: "2020年第53周",
        noteTitle: "2020年第53周",
        periodStart: "2020-12-28",
        periodEnd: "2021-01-03",
        periodKey: "2020-W53",
        year: "2020",
        isoYear: "2020",
        week: "53",
        weekNumber: "53",
        weekPadded: "53",
        weekTitle: "2020年第53周",
        weekStart: "2020-12-28",
        weekEnd: "2021-01-03",
        weekKey: "2020-W53",
    });

    const yearly = periodStamps(localDate(2026, 12, 19)).yearly;
    assert.deepEqual(periodTemplateVariables("yearly", yearly), {
        periodTitle: "2026年",
        noteTitle: "2026年",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        periodKey: "2026",
        year: "2026",
        yearTitle: "2026年",
        yearStart: "2026-01-01",
        yearEnd: "2026-12-31",
    });
});

test("模板只替换明确支持的周期变量，其它内容保持原样", () => {
    const weekly = isoWeekStamp(localDate(2026, 1, 1));
    const variables = periodTemplateVariables("weekly", weekly);
    const source = [
        "# {{ periodTitle }}（{{weekPadded}}）",
        "{{periodStart}} 至 {{periodEnd}}，键 {{periodKey}}",
        "{{noteTitle}} / {{week}} / {{weekNumber}} / {{isoYear}}",
        "未知 {{unknown}}；原生 {{ .title }}；prototype {{toString}}",
        "单花括号 {year}；重复 {{year}} / {{year}}",
        "代码 `{{year}}` 与 ```{{week}}``` 由思源模板引擎处理",
    ].join("\n");
    const expanded = expandPeriodTemplate(source, variables);
    assert.equal(expanded.changed, true);
    assert.equal(expanded.content, [
        "# 2026年第1周（01）",
        "2025-12-29 至 2026-01-04，键 2026-W01",
        "2026年第1周 / 1 / 1 / 2026",
        "未知 {{unknown}}；原生 {{ .title }}；prototype {{toString}}",
        "单花括号 {year}；重复 2026 / 2026",
        "代码 `2026` 与 ```1``` 由思源模板引擎处理",
    ].join("\n"));
});

test("没有可替换变量时报告未改动，供插件跳过临时模板", () => {
    const unchanged = expandPeriodTemplate("# 只有原生模板\n{{ .title }}\n{{unknown}}\n", {year: "2026"});
    assert.equal(unchanged.changed, false);
    assert.equal(unchanged.content, "# 只有原生模板\n{{ .title }}\n{{unknown}}\n");
});

test("展开带 UTF-8 文件头的模板时去掉文件头，保留 Markdown 标题和列表", () => {
    const expanded = expandPeriodTemplate("\uFEFF# {{noteTitle}}\n\n## 本周进展\n\n- \n", {noteTitle: "2026年第51周"});
    assert.equal(expanded.changed, true);
    assert.equal(expanded.content, "# 2026年第51周\n\n## 本周进展\n\n- \n");
    assert.equal(expanded.content.startsWith("\uFEFF"), false);
});

test("文档路径模板归一化：去空白、统一斜杠、补前导斜杠，空路径视为未设置", () => {
    assert.equal(normalizeDocPathTemplate(""), "");
    assert.equal(normalizeDocPathTemplate("   "), "");
    assert.equal(normalizeDocPathTemplate("/"), "");
    assert.equal(normalizeDocPathTemplate(" 日记\\2026\\2026-12-26 "), "/日记/2026/2026-12-26");
    assert.equal(normalizeDocPathTemplate("/周记/{{isoYear}}/{{weekTitle}}"), "/周记/{{isoYear}}/{{weekTitle}}");
});

test("日记路径模板按目标日期展开，最后一段就是文档标题", () => {
    const variables = dailyPathVariables("2026-12-26");
    assert.ok(variables);
    assert.deepEqual(variables, {
        date: "2026-12-26",
        year: "2026",
        month: "12",
        day: "26",
        title: "2026-12-26",
        noteTitle: "2026-12-26",
    });
    assert.equal(dailyPathVariables("2026-02-30"), null);
    assert.deepEqual(expandDocPathTemplate("/日记/{{year}}/{{month}}/{{ date }}", variables), {
        path: "/日记/2026/12/2026-12-26",
        title: "2026-12-26",
        parent: "/日记/2026/12",
        segments: ["日记", "2026", "12", "2026-12-26"],
    });
    assert.equal(expandDocPathTemplate("日记/{{year}}/{{month}}/{{day}}", variables).path, "/日记/2026/12/26");
    assert.equal(expandDocPathTemplate("/{{date}}", variables).parent, "/");
});

test("周记、年记路径模板使用各自周期的变量，允许自定义标题段", () => {
    const weekly = isoWeekStamp(parseDateKey("2026-12-26"));
    const weeklyVars = periodPathVariables("weekly", weekly);
    assert.equal(weeklyVars.title, weekly.title);
    assert.equal(weeklyVars.isoYear, "2026");
    assert.equal(expandDocPathTemplate("/周记/{{isoYear}}/{{weekTitle}}", weeklyVars).path, `/周记/2026/${weekly.title}`);
    const customWeekly = expandDocPathTemplate("/周记/{{isoYear}}/W{{weekPadded}}", weeklyVars);
    assert.equal(customWeekly.path, "/周记/2026/W52");
    assert.equal(customWeekly.title, "W52");
    assert.equal(customWeekly.parent, "/周记/2026");

    const yearly = yearlyStamp(parseDateKey("2026-12-26"));
    const yearlyVars = periodPathVariables("yearly", yearly);
    assert.deepEqual(expandDocPathTemplate("/年记/{{year}}/{{yearTitle}}", yearlyVars).path, "/年记/2026/2026年");
    assert.equal(expandDocPathTemplate("/归档/{{periodKey}}", yearlyVars).path, "/归档/2026");
});

test("路径模板拒绝空模板、未知变量、空路径段和危险路径段", () => {
    const vars = {year: "2026", title: "2026年"};
    const cases = [
        ["", "empty-template"],
        ["/", "empty-template"],
        ["/年记/{{unknown}}", "unknown-variable"],
        ["/年记/{{ .title }}", "unknown-variable"],
        ["/年记/{{}}", "unknown-variable"],
        ["/年记/{{toString}}", "unknown-variable"],
        ["/年记/{{year}}/", "empty-segment"],
        ["/年记//{{title}}", "empty-segment"],
        ["/年记/../{{title}}", "invalid-segment"],
        ["/年记/./{{title}}", "invalid-segment"],
    ];
    for (const [template, code] of cases) {
        assert.throws(
            () => expandDocPathTemplate(template, vars),
            (error) => error instanceof DocPathTemplateError && error.code === code,
            template,
        );
    }
});

test("历史路径辅助函数取出叶子标题与父目录", () => {
    assert.equal(leafTitleOfHPath("/日记/2026/12/2026-12-26"), "2026-12-26");
    assert.equal(leafTitleOfHPath("/2026年第51周"), "2026年第51周");
    assert.equal(leafTitleOfHPath("/"), "");
    assert.equal(parentHPathOf("/日记/2026/12/2026-12-26"), "/日记/2026/12");
    assert.equal(parentHPathOf("/2026年第51周"), "/");
    assert.equal(parentHPathOf("/"), "/");
});
