# Multi Daily Notes (`siyuan-multi-daily`)

Use several SiYuan notebooks as daily-note notebooks at the same time: for example, a “Tasks” notebook for daily plans and a “Notes” notebook for ideas and knowledge. Each bound notebook can also have its own weekly and yearly notes, with independent daily, weekly, and yearly templates. Starting with **v0.4.0**, you can backfill or open any chosen period, choose **Off / Create silently / Create and open** separately for each period and trigger, and use period-aware template variables in weekly and yearly templates.

Starting with **v0.4.2**, the settings panel and backfill dialog use their own high-contrast blue palette instead of grey or translucent theme surfaces and secondary text, keeping labels readable in light, dark, and custom themes.

Starting with **v0.4.3**, weekly notes live in the same directory tree as native daily notes. The plugin takes the parent of Sunday’s native daily path for the selected week and replaces the date leaf with the weekly title. For example, when that notebook saves Sunday as `/日记/2026/12/2026-12-20`, its weekly note is saved at `/日记/2026/12/2026年第51周` rather than under a separate `/周记/2026/...` tree. Weekly notes created by earlier versions are moved to the new location with their original documents and content preserved.

Starting with **v0.5.0**, **the weekly note replaces the Sunday daily note**. On a Sunday the plugin no longer creates or opens a separate Sunday daily note; it only creates or opens the weekly note for that date’s ISO week. The weekly note is that Sunday’s diary. Monday–Saturday diary behavior, weekly paths and titles, and period templates and variables remain unchanged. Existing Sunday daily notes made before upgrading are migrated or archived losslessly as described in [Data and compatibility](#data-and-compatibility); they are never deleted outright.

Starting with **v0.6.0**, each binding can set a custom full document path template for daily, weekly, and yearly notes (for example `/日记/{{year}}/{{month}}/{{date}}` or `/周记/{{isoYear}}/{{weekTitle}}`); the last path segment is the document title. Leaving a path empty keeps the original save location exactly. Existing documents are reused as-is and are never moved or rewritten just because a path changed.

## Features

A native SiYuan daily-note action targets one notebook and has no native weekly or yearly notebook entry. This plugin binds multiple notebooks at once:

- **Daily notes** keep using the notebook’s native save path, such as `Diary/Year/Month/YYYY-MM-DD`, along with its dynamic icon and date aliases from Monday through Saturday. **On Sunday no native Sunday daily note is created; the corresponding weekly note is handled instead.**
- **Weekly and yearly notes** are regular SiYuan documents in the bound notebook:
  - Weekly notes reuse the parent directory that this notebook’s native daily-note settings use for **Sunday**, replacing the date leaf with a title such as `2026年第51周`. Weeks follow ISO 8601 (Monday–Sunday; the week containing the year’s first Thursday belongs to the new ISO year), so any day in the same ISO week resolves to the same weekly note. The notebook’s own native settings decide the year and month folders, or a direct placement at the notebook root.
  - Yearly notes are saved at `/年记/<Gregorian year>年`.
- **Independent templates:** every notebook binding has its own daily, weekly, and yearly template. **Also create weekly notes Monday–Saturday** and **Also create yearly notes** default to off and can be enabled separately. **On Sunday the weekly note always serves as that day’s diary and uses the binding’s weekly template**, whether or not “Also create weekly notes Monday–Saturday” is checked.
- **Backfill and chosen periods:** pick any date and a period type to create and open the daily note for that date, the weekly note for its ISO week, or the yearly note for its Gregorian year. Past and future dates are supported. **Backfilling on a Sunday, or choosing Daily for a Sunday date, targets the corresponding weekly note instead of a Sunday daily note.**
- **Finer automatic actions:** on startup and when entering a new period, choose Off, Create silently, or Create and open independently for daily, weekly, and yearly notes. On Sundays the daily action also applies to the corresponding weekly note and is combined with any enabled weekly action.
- **Never overwrite content:** an existing weekly or yearly note at the target path is reused unchanged; the plugin does not reapply templates or overwrite its body. Existing notes are preserved during the Sunday conversions described below, and SiYuan’s native daily-note feature is not turned off.

## Usage

1. Enable “Multi Daily Notes” under Settings → Bazaar → Downloaded → Plugins.
2. Configure the save path and icon of each notebook you want to use as a daily-note notebook in SiYuan. Its native daily template can also be set here and is available as the default option for the plugin’s daily template.
3. Open Multi Daily Notes settings (Settings → Plugins → Multi Daily Notes, or search the command palette for `多日记本：设置`).
4. Click **Add notebook**, choose a notebook, and give it a display name such as “Tasks” or “Reading notes”.
5. Under the binding choose a **Daily template**. Optionally enable **Also create weekly notes Monday–Saturday** or **Also create yearly notes**, then choose their templates. Even when weekly creation is unchecked, Sunday uses the selected weekly template.
6. Each period type has an optional **Daily path**, **Weekly path**, and **Yearly path** field: a full path template starting with `/` that may contain variables, for example `/日记/{{year}}/{{month}}/{{date}}`. Leave it empty to keep the original save location. A live example for the current period appears below each field.
7. Configure **Automatic creation and opening** as needed. Test with **Open all daily, weekly, and yearly notes now**, or use **Backfill / open a chosen period** for a specific date.

### Daily templates

- **Follow notebook setting (default):** use the notebook’s native SiYuan daily template; an empty native setting means a blank daily note. Existing installations keep this option after upgrading.
- **No template (blank daily note):** create a blank daily note for this binding even when the notebook has a native daily template configured.
- **Any workspace template:** list templates under SiYuan’s `data/templates`.

SiYuan’s native daily-note API has no per-call template parameter and reads the target notebook’s own `dailyNoteTemplatePath`. When a binding explicitly selects a daily template (including “No template”) that differs from the notebook’s current setting, the plugin temporarily switches only that notebook’s setting for the instant of creation, takes the creation result, and immediately restores the original value. Restoration is verified and retried; failure is reported explicitly. Bindings using “Follow notebook setting” never modify notebook configuration. SiYuan’s native daily-note button continues to follow the notebook’s own setting.

Sunday does not call the native daily-note creation API and does not switch the notebook’s daily template. Daily templates (both the notebook’s native template and the binding override) apply only Monday–Saturday. Sunday notes are always created from the weekly template.

### Weekly and yearly templates

Every binding has independent **Weekly template** and **Yearly template** selectors. Their options are the workspace templates under `data/templates` plus **No template (blank weekly/yearly note)**. SiYuan has no native weekly/yearly setting, so there is no “Follow notebook setting” option here.

- The selected workspace template is rendered by the SiYuan kernel as part of the creation request. No notebook configuration is temporarily changed.
- **Sunday diaries are weekly notes:** on Sunday the binding creates its weekly note from the weekly template even when “Also create weekly notes Monday–Saturday” is unchecked. An existing weekly note is reused without rendering the template again.
- Choosing “No template” creates a blank weekly or yearly note.
- Before creation the plugin checks that the template still exists. If it has been deleted, creation fails explicitly without first creating an empty document; it never falls back silently to another template.
- If a weekly or yearly note already exists at the target path, it is reused without applying the template again. To rebuild with another template, back up and move the existing document before creating again, or edit it manually.
- If a selected template is later deleted from the workspace, the selector marks that option as missing.
- The plugin never rewrites the selected template file itself.

#### Period variables

Weekly and yearly templates may use these variables. Before creation the plugin replaces them with plain text for the chosen target period, then hands the template to SiYuan. Backfilled past periods and pre-created future periods therefore receive target-period values, not the system’s current date. Daily templates do not use these period variables; because Sunday is handled by the weekly note, Sunday notes use the weekly variables below.

| Variable | Weekly note value | Yearly note value |
| --- | --- | --- |
| `{{periodTitle}}`, `{{noteTitle}}` | Document title, e.g. `2026年第1周` | Document title, e.g. `2026年` |
| `{{periodKey}}` | ISO week key, e.g. `2026-W01` | Gregorian year key, e.g. `2026` |
| `{{periodStart}}`, `{{periodEnd}}` | Local dates of Monday and Sunday, e.g. `2025-12-29`, `2026-01-04` | Local dates of January 1 and December 31, e.g. `2026-01-01`, `2026-12-31` |
| `{{year}}` | ISO year, e.g. `2026` | Gregorian year, e.g. `2026` |
| `{{isoYear}}` | ISO year, same as `{{year}}` | Not supported; left unchanged |
| `{{week}}`, `{{weekNumber}}` | Unpadded week, e.g. `1`, `53` | Not supported; left unchanged |
| `{{weekPadded}}` | Two-digit week, e.g. `01`, `53` | Not supported; left unchanged |
| `{{weekTitle}}` | Same as `{{periodTitle}}` | Not supported; left unchanged |
| `{{weekStart}}`, `{{weekEnd}}` | Same as `{{periodStart}}`, `{{periodEnd}}` | Not supported; left unchanged |
| `{{weekKey}}` | Same as `{{periodKey}}` | Not supported; left unchanged |
| `{{yearTitle}}` | Not supported; left unchanged | Same as `{{periodTitle}}` |
| `{{yearStart}}`, `{{yearEnd}}` | Not supported; left unchanged | Same as `{{periodStart}}`, `{{periodEnd}}` |

- Names are case-sensitive, and spaces inside braces are allowed, for example `{{ weekStart }}`. Only the names above are replaced. Typos, unknown names, and other native template expressions stay intact for SiYuan’s template engine.
- Replacement happens before native rendering and is plain text: a known placeholder written in a comment or code block is also replaced. To display the literal syntax instead of a value, use SiYuan’s template escaping syntax or avoid writing that known placeholder directly in the body.
- Native SiYuan expressions such as “current time” still evaluate at render time. When a template needs dates from the chosen period, use the variables above. For example, a weekly body can use `**This week:** {{periodStart}} 至 {{periodEnd}}`, and a yearly body `**This year:** {{yearStart}} 至 {{yearEnd}}`.
- SiYuan already displays the document title above the body, and weekly and yearly notes are named automatically for their period. A template normally does not need an H1 heading repeating that title; adding one displays the same title twice.
- If the template contains none of these period variables, the selected original template is used directly. Otherwise the replaced content is written to `data/templates/.siyuan-multi-daily/rendered-periodic-template.md` for that creation and deleted immediately afterward. This hidden temporary template is excluded from the plugin’s template selectors. If SiYuan or the plugin is forcibly terminated during creation, a leftover hidden temporary file is cleaned on the next plugin load.

### Document paths (daily, weekly, yearly)

Since v0.6.0 every binding has a path field under Daily, Weekly, and Yearly. Each field takes a **full path template** starting with `/`; the last segment is the document title. Leave it empty to keep the original behavior exactly:

| Period | Empty (original behavior) | Example template |
| --- | --- | --- |
| Daily | That notebook’s native daily-note save path in SiYuan | `/日记/{{year}}/{{month}}/{{date}}` |
| Weekly | Parent folder of Sunday’s native daily note, leaf named with the weekly title | `/周记/{{isoYear}}/{{weekTitle}}` |
| Yearly | `/年记/<year>年` | `/年记/{{year}}/{{yearTitle}}` |

Available variables (evaluated for the target date or period, never the system clock):

- Daily path: `{{date}}` (`YYYY-MM-DD`), `{{year}}`, `{{month}}`, `{{day}}`, plus `{{title}}` and `{{noteTitle}}` (same as the date).
- Weekly and yearly paths: exactly the period variables listed above, plus `{{title}}` (the default period title). Native SiYuan template syntax such as `{{ .title }}` inside a path is rejected as an unsupported variable; use `{{title}}` instead.

Behavior and boundaries:

- The last path segment becomes the document title; `{{noteTitle}}` in weekly and yearly body templates also uses that actual title (identical to `{{periodTitle}}` when no custom path is set).
- Each field shows a live example for the current period. On save the plugin validates unknown variables, empty segments (including a trailing `/`), and `.` or `..`; an invalid value shows the reason and reverts without saving.
- **Existing documents are reused, never moved or rewritten:**
  - Daily: first the plugin looks for any document carrying this date’s `custom-dailynote-YYYYMMDD` attribute (including native SiYuan daily notes and previously created diaries) and reuses it; otherwise, if a document already exists at the target path, it gets the date attribute and is reused; only then is a new note created. Changing the daily path therefore never moves today’s or historical diaries.
  - Weekly/yearly: an existing document at the target path is reused without reapplying or overwriting the template.
- **Sundays:** the daily flow is carried by the corresponding weekly note and uses the weekly path; when the weekly path is empty, the original rule still applies (follow Sunday’s native daily parent folder). An existing native Sunday daily note is still migrated or archived losslessly by the v0.5.0 convergence rules, including moving it to a custom weekly path and creating any missing parent documents.
- With a custom weekly path, old weekly notes saved by v0.4.2 and earlier under `/周记/<ISO year>/<weekly title>` are still moved losslessly to the new target when that period is processed again; if a weekly note already exists at the target path, the new document is reused.
- **How a custom-path daily note is created:** the plugin no longer calls native `createDailyNote`; it expands the path template, creates the note with `createDocWithMd`, and writes the `custom-dailynote-YYYYMMDD` attribute, without temporarily changing any notebook setting. “Follow notebook setting” still reads the notebook’s native daily template for rendering the body.
- If the diary template uses native SiYuan time functions, a custom-path diary created by backfilling a past date renders them at the current system time (same as weekly and yearly templates). To get the target date when backfilling, leave the daily path empty to use native creation or use a template without native time functions.
- SiYuan’s own Diary button always follows the notebook’s native daily save path and is unaffected by the custom path.

### Templates referencing each other

Creation and opening are two phases. The plugin first creates all required notes in binding order; within each binding the daily flow comes first, but on Sunday that flow and the weekly flow merge into the same weekly note, which is created only once with the weekly template. Only after all creation finishes does it start opening tabs: weekly first (including Sunday weekly notes reached through the daily flow), then yearly, then Monday–Saturday daily notes, preserving binding order within each kind. When daily notes are enabled, the daily note of the last enabled binding becomes the active tab.

Because all notes have been created before tabs open and templates render, a template can query another note created in the same run. For example, a structured task-daily template can embed the notes diary or a weekly note created in that week. Put the notebook containing referenced notes before the notebook whose template references them. The plugin does not rewrite embedded SQL in templates; SiYuan resolves it.

## Automatic creation and opening

**Automatic creation and opening** is configured separately by period:

| Period | On SiYuan startup | On entering a new period |
| --- | --- | --- |
| Daily | Off / Create silently / Create and open | Off / Create silently / Create and open |
| Weekly | Off / Create silently / Create and open | Off / Create silently / Create and open |
| Yearly | Off / Create silently / Create and open | Off / Create silently / Create and open |

- **Off:** this trigger does nothing for that period type.
- **Create silently:** create the document in its target notebook without opening a tab or showing a success notice for automatic opening. Creation failures are still reported. This prepares notes in the background for you to open later.
- **Create and open:** create the note, then open it in a tab. An already-open document is reused and reported as already open.
- **On startup:** after SiYuan starts and its layout is ready, check enabled period types whose current period has not been handled.
- **On entering a new period:** while SiYuan remains running, crossing midnight also triggers daily handling; entering a new ISO week triggers weekly handling; entering a new Gregorian year triggers yearly handling. Waking from sleep is checked too.
- **Sunday rule:** on Sunday both the daily action and the weekly action point to the same weekly note. The daily action applies even when “Also create weekly notes Monday–Saturday” is unchecked; an enabled weekly action is combined with it. If either asks to create, the weekly note is created; if either asks to create and open, it opens (Create and open takes precedence over Create silently, which takes precedence over Off). Nothing happens only when both are Off. The shared weekly note is created once and opened at most once per trigger.
- **Sunday records:** each flow that leads to the shared weekly note records its own handled result. For example, when only the daily action creates silently, only the daily marker is stored; when an enabled weekly action also runs, the ISO-week marker is stored as well. The same Sunday is not processed twice because of these two flows.
- **Handled periods are recorded:** for each handled period the plugin stores the most recent processed date, ISO week (`YYYY-Www`), or year locally per workspace. Rechecking the same period does not create or open it again. Successful silent creation is recorded too, so a note created silently at startup is not then automatically opened by a later check; manual opening still works.
- **Partial failures retry:** a period is recorded as handled for a kind only when none of its enabled bindings failed. If any failed, the next trigger retries; notes already created or already existing are reused.
- Monday–Saturday, weekly and yearly rules only run when at least one binding enables the corresponding kind. On Sunday the daily action always applies to the weekly note without requiring weekly to be checked; yearly rules still require yearly to be enabled. Changing any automatic rule clears this device’s automatic handling records so the new rules apply on the next trigger.
- The old startup/date-change switches migrate automatically: enabled periods become “Create and open”, disabled ones become “Off”. Weekly and yearly notes default to disabled for old configurations, so upgrading does not unexpectedly create them.

## Backfill and chosen periods

Click **Backfill / open a chosen period** in the top bar, run `多日记本：补记或打开指定周期` from the command palette, or use the button at the bottom of settings.

- Choose a target date (local today by default; any past or future date via the date control), then choose Daily, Weekly, or Yearly. The dialog shows the target period title and date range. For example, `2026-01-01` with Weekly targets ISO `2026-W01`, titled `2026年第1周`, spanning `2025-12-29` through `2026-01-04`. The weekly note is saved according to the binding’s custom weekly path template, or to the notebook’s native daily-note settings when that path is empty.
- **Sundays:** choosing Daily for a Sunday shows the week’s weekly title and range, then creates/reuses and opens the weekly note in every enabled binding. No Sunday daily note is created or opened. Choosing Weekly directly also handles weekly notes, but only for bindings with weekly creation enabled.
- Only period types supported by at least one enabled binding are listed, with the number of notebooks that will be handled. Confirming creates/reuses and opens the note for that period in every enabled binding for the selected kind.
- Backfill handles only the selected kind, does not require automatic opening to be on for that kind, and is not limited by Off or Create silently. It does not change automatic handling records.
- Existing weekly notes are not re-rendered or overwritten. If a target is already open in an editor tab, that tab is reused without opening a duplicate.

## Manual entry points

- Stacked-calendar icon at the left of the top bar: immediately create and open current-period daily, weekly, and yearly notes for all enabled kinds. This entry always creates and opens and ignores automatic rules. On Sunday the daily entry handles only the corresponding weekly note, merged with the weekly flow, and creates no Sunday daily note.
- Calendar-with-plus icon at the left of the top bar: open **Backfill / open a chosen period**.
- Command palette: `多日记本：打开今天的日记、周记和年记`.
- Command palette: `多日记本：补记或打开指定周期`.
- Command palette: `多日记本：设置`.
- Command palette: `多日记本：重置自动打开记录`.

Reset only clears this device’s automatic handled markers for daily, weekly, and yearly notes. It deletes no documents and does not affect configuration or templates.

## Data and compatibility

- Plugin configuration lives in the workspace at `data/storage/petal/siyuan-multi-daily/config.json`, schema version `5`. Each binding contains:
  - `templatePath`: `null` follows the notebook’s native daily template, `""` means blank daily notes, and a path beginning with `/` is a workspace template.
  - `weeklyEnabled`, `weeklyTemplatePath`, `yearlyEnabled`, `yearlyTemplatePath`: old configurations missing these fields read them as `false`, `""`, `false`, `""`. Upgrading therefore leaves daily behavior unchanged and does not enable weekly or yearly notes.
  - `dailyPath`, `weeklyPath`, `yearlyPath` (added in v0.6.0): custom document path templates starting with `/`. Old configurations missing these fields, or a field left empty, read as `""` and keep the original save locations exactly.
- Configuration also contains `autoRules`, keyed by `daily`, `weekly`, `yearly` and `startup`, `rollover`, with values `off`, `silent`, or `open`. The v0.3.x booleans `autoOpenOnStartup` and `autoOpenOnRollover` migrate as described above and are no longer used after saving with the new version.
- Automatic handling records live in this device’s `localStorage`, separated by workspace path, with independent keys for daily, weekly, and yearly notes. Manual backfill and immediate-open operations do not depend on these records. Reset or changing rules clears them.
- **v0.5.0 Sunday normalization and existing notes:** Sunday never calls native `createDailyNote`. Existing Sunday daily notes made before upgrading are handled as follows; these operations change only location, title, or internal daily markers and never rewrite the body:
  - **Sunday daily alone, without a weekly note:** when that Sunday is next opened, backfilled, or handled automatically, the original daily document is renamed in place to the weekly title `YYYY年第N周` in the same parent that the notebook’s native settings use for Sunday. Its document ID, body, formatting, existing attributes, references, and child documents are preserved, and no weekly template is applied over it.
  - **Sunday daily coexisting with an existing weekly note:** the plugin discovers these pairs at startup and converges them losslessly. If the existing weekly note is blank (only empty paragraphs and no child documents), the content-bearing former Sunday daily becomes the canonical weekly note in place; the blank weekly is renamed and archived as a child of that weekly. If the existing weekly is non-blank, it is kept unchanged as canonical and the old Sunday daily is renamed and archived as its child document.
  - **What archiving preserves:** an archived old Sunday daily keeps its document ID, complete body and formatting, child documents, user attributes, bookmarks, and references. Only its active native marker `custom-dailynote-YYYYMMDD` is removed, while `custom-multi-daily-archived-dailynote` and `custom-multi-daily-archived-week` record its archived date and week key so it is no longer treated as an active Sunday daily. An archived blank weekly also keeps its original ID and content. The plugin does not delete these documents.
  - **Lone historical Sunday dailies:** startup automatically converges only pairs that already coexist; the plugin does not bulk-rewrite years of standalone Sunday daily notes. Each standalone note is converted by the in-place rule the next time that Sunday is processed.
- v0.4.2 and earlier saved weekly notes at `/周记/<ISO year>/<weekly title>` inside the bound notebook. When an old weekly note is opened, backfilled, or processed automatically after upgrading, the plugin moves that document to the new location if no weekly note exists there yet. The move preserves the document ID, body, attributes, references, and child documents. Only after a successful move does the plugin remove empty `/周记/<year>` and `/周记` folders created by older versions; any folder with content, a non-empty paragraph, or other documents is kept. If a weekly note already exists at the new location, it is reused and the old document is left untouched. The plugin does not move all old weekly notes during loading. Yearly note locations are unchanged.
- The plugin communicates only with the local SiYuan kernel. It does not use the network or upload content.
- Uninstalling does not delete any note or edit/delete user templates. It cleans the plugin’s own temporary template.

## Development

Requires Node.js 24 or newer.

```bash
npm install
npm run check   # tsc --noEmit
npm test        # unit tests for dates, ISO weeks, Sunday-to-weekly mapping, period expansion, and document path templates
npm run build   # output to dist/
```

During development, copy `dist/` into the workspace at `data/plugins/siyuan-multi-daily/`, reload the UI, and enable the plugin in its settings.

## Known boundaries

- Desktop / desktop browser only; mobile is not adapted.
- Automatic handling requires SiYuan to be running. Nothing is created in the background while SiYuan is closed; the current period is handled when SiYuan starts again. Automatic rules apply per period type, not separately to each notebook.
- Dates use the frontend/browser’s local time zone and the date input’s `YYYY-MM-DD` value. There is no separate time-zone selector.
- Default save locations keep the original behavior: daily notes use each notebook’s native save path, weekly notes follow the Sunday parent directory from that notebook’s native daily settings, and yearly notes use `/年记/...` inside the bound notebook. Since v0.6.0 all three period types can have their own full path template; leaving it empty keeps these defaults. Changing a path only affects notes created or looked up afterwards; existing documents do not move automatically, and a document that already carries the daily date attribute for a date (even outside the new path) is reused. Changing the native daily settings also changes where weekly notes are looked up when the weekly path is empty; existing documents do not move automatically.
- A custom-path daily note is created with `createDocWithMd` plus the daily date attribute instead of native `createDailyNote`; native SiYuan time functions in the diary template evaluate at render time when backfilling past dates. SiYuan’s own Diary button always follows the notebook’s native daily settings.
- Period variables apply only to workspace Markdown templates for weekly and yearly notes. They do not change native template-engine behavior. Native template time functions still evaluate at render time because SiYuan has no native notion of “the chosen period’s current time”.
- Weekly and yearly notes use workspace document templates only; there is no native period setting to inherit.
- When an independent daily template is selected, the notebook’s native daily-template field is switched briefly at creation. If SiYuan or the plugin is forcibly terminated at precisely that moment, check that notebook’s native daily-template setting in SiYuan. Weekly and yearly creation never changes notebook settings, but writes and cleans the hidden temporary template described above when period variables are present.

## Acknowledgements

The daily multi-notebook workflow comes from SiYuan users’ need to run several daily notebooks in parallel. For template ideas you can also explore [Achuan-2/siyuan-note-templates](https://github.com/Achuan-2/siyuan-note-templates).
