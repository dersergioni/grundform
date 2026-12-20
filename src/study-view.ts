// The study tab: the rows of the dictionary note as cards with spaced repetition, and the same rows to browse one
// by one or as a list.

import {
    debounce,
    ItemView,
    type KeymapEventListener,
    MarkdownView,
    type Modifier,
    Notice,
    normalizePath,
    Platform,
    Scope,
    type TAbstractFile,
    type WorkspaceLeaf,
} from "obsidian";
import { type Grade, Rating } from "ts-fsrs";
import type { ExampleSentence } from "./card.ts";
import { addSpeaker } from "./card-view.ts";
import { dictionaryLanguages, splitRow } from "./dictionary.ts";
import { chooseDictionaryNote, createDictionaryNote } from "./dictionary-modals.ts";
import type { RowWords } from "./examples.ts";
import { languageName, type Shape } from "./languages.ts";
import type GrundformPlugin from "./main.ts";
import { serialize } from "./study-log.ts";
import {
    type Answer,
    cardStatus,
    type Direction,
    type Flag,
    formatInterval,
    forNote,
    isStudied,
    learnedPercent,
    lookupQuery,
    type Mark,
    Progress,
    streak,
    type StudyCard,
    studyCard,
    studyQueue,
    studiedRow,
    type StudyRow,
    studyRows,
    studyTotals,
    zoneOffset,
} from "./study.ts";
import { add, addIconButton, addLanguageLabel, addLines, addSvg, errorText } from "./ui.ts";

export const kStudyViewType = "grundform-study";

// The row that Browse shows is written to the study folder once the arrows have rested this long.
const kBrowseSaveMs = 1000;
// Bringing the tab to the front reads the answers again unless they were read this recently.
const kFreshMs = 2000;
// An answer given this long after the answer was shown takes the time of the rating, as the card has been put aside.
const kStaleMs = 60_000;
// The ratings take the place of Show answer, so a click on them this soon after the answer was shown is the second tap
// of a double tap and is ignored.
const kRatingPauseMs = 400;

const kGrades: [rating: Grade, label: string][] = [
    [Rating.Again, "Again"],
    [Rating.Hard, "Hard"],
    [Rating.Good, "Good"],
    [Rating.Easy, "Easy"],
];

// The icon of the button that shows an example: lines of text after a quotation bar.
const kExampleIcon: Shape[] = [
    ["path", { d: "M17 6H3" }],
    ["path", { d: "M21 12H8" }],
    ["path", { d: "M21 18H8" }],
    ["path", { d: "M3 12v6" }],
];

// The icon of the button that flags a row: a flag on its pole.
const kFlagIcon: Shape[] = [
    ["path", { d: "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" }],
    ["path", { d: "M4 22v-7" }],
];

// The icon of the button that shows Browse as a list: a box of three rows.
const kListIcon: Shape[] = [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
    ["path", { d: "M3 9h18" }],
    ["path", { d: "M3 15h18" }],
];

type Mode = "learn" | "browse" | "flagged";

// The example sentences of the row on screen. The languages whose example is open stay open while the row stays,
// also when Learn shows the answer.
interface RowExamples {
    words: RowWords;
    // The words of the row in one string; an edit of the row makes it another row.
    key: string;
    open: Set<string>;
    sentences?: ExampleSentence[];
    error?: string;
    loading: boolean;
}

interface StudyData {
    path: string;
    // The line of the table header in the note: row i of the table is on line start + 2 + i.
    start: number;
    rows: StudyRow[];
    // The languages of the entry columns of the note, in their order.
    languages: string[];
    front: string;
    progress: Progress;
    // Study files that could not be read.
    unread: number;
}

// The learned percents of the two cards of a row, from the learner's own language and to it, such as "58 / 12", or
// "new" or "known" for both; nothing for a row that gives no cards.
function learnedText(data: StudyData, row: StudyRow): string {
    if (!isStudied(row, data.front)) {
        return "";
    }
    const learned = (direction: Direction): string => {
        const card = data.progress.get(row.number, direction, data.front);
        return !card ? "new" : card.known ? "known" : String(learnedPercent(card));
    };
    const forward = learned("forward");
    const reverse = learned("reverse");
    return forward === reverse && (forward === "new" || forward === "known") ? forward : `${forward} / ${reverse}`;
}

function totalsText(data: StudyData): string {
    const { words, review, known, learning } = studyTotals(data.rows, data.progress, data.front);
    const fresh = words - review - known - learning;
    const counts = `${words} words: ${review} in review, ${learning} learning, ${fresh} not started`;
    return known > 0 ? `${counts}, ${known} known` : counts;
}

function addButton(parent: HTMLElement, cls: string, text: string, onClick: () => void): HTMLButtonElement {
    const button = add(parent, "button", cls, text);
    button.addEventListener("click", onClick);
    return button;
}

function sameCard(a: StudyCard, b: StudyCard): boolean {
    return a.row.number === b.row.number && a.direction === b.direction && a.from === b.from;
}

// The row of the table as the shown mode draws it, waiting up to ten seconds for the drawing. The first wait lets
// the scroll that Obsidian applies with the next frame happen first.
async function drawnRow(view: MarkdownView, row: StudyRow): Promise<HTMLTableRowElement | undefined> {
    for (let attempt = 0; attempt < 200; attempt++) {
        await sleep(50);
        for (const table of Array.from(view.contentEl.querySelectorAll("table"))) {
            // The header is the first row of the drawn table. A cell in Live Preview also holds its source, hidden,
            // and the hidden mode keeps its drawn table.
            const item = table.rows[row.index + 1];
            if (item?.isShown() && item.cells[0]?.innerText.trim() === String(row.number)) {
                return item;
            }
        }
    }
    return undefined;
}

export class StudyView extends ItemView {
    private readonly plugin: GrundformPlugin;
    private mode: Mode = "learn";
    private data: StudyData | undefined;
    private problem = "";
    // Whether the problem is that no dictionary note is chosen, which the tab offers to choose or create.
    private noNote = false;
    // The card that Learn shows, whether its answer is shown, and when. The intervals on the buttons and the answer
    // both take that time, so the fuzz of the schedule gives the interval the button shows. Drawing the tab after a
    // pause, as when Obsidian comes back to the screen, moves the time to then.
    private card: StudyCard | undefined;
    private revealed = false;
    private shownAt = 0;
    // When the answer was shown, for the pause of the ratings; shownAt moves when study resumes after a pause.
    private revealedAt = 0;
    // The answers given in this tab, latest last, for Undo.
    private readonly given: Answer[] = [];
    // The row that Browse shows, by number and by position in the table, which tells rows with one number apart.
    private browseNumber = 1;
    private browsePosition = -1;
    // When the row was chosen, here or on another device, so that only a row chosen later replaces it.
    private browseTime = 0;
    // Whether Browse shows all rows as a list, one line each, rather than one row in full.
    private browseList = false;
    // When the answers were last read.
    private loadedAt = 0;
    private rowExamples: RowExamples | undefined;
    // Whether Open the row in the note is at work.
    private opening = false;
    // Reloads, answers and undos run one after another, so that none of them works on data that another replaces.
    private pending: Promise<void> = Promise.resolve();
    // A reload while a button is held draws the tab only once it is released: a button replaced between the press and
    // the release never gets its click, and the press that makes the tab active starts a reload.
    private pointerDown = false;
    private renderOnRelease = false;
    // Whether the first click of a double or triple click has shown another view, such as a line of the list shown in
    // full: the clicks that follow would land on whatever is under the pointer there, such as Reset, so they are
    // dropped, with the presses that would focus it.
    private dropRepeatedClicks = false;
    // An editor saves the note while you type, so the note is read again only once the changes stop.
    private readonly noteChanged = debounce(() => this.serial(() => this.reload(false)), 500, true);
    private readonly settingsChanged = debounce(() => this.serial(() => this.reload(true)), 500, true);
    private readonly saveBrowseRow = debounce(
        () => {
            this.plugin.studyLog
                .saveBrowseRow({ row: this.browseNumber, time: this.browseTime })
                .catch((error: unknown) => {
                    console.warn("grundform: the row of Browse was not saved", error);
                });
        },
        kBrowseSaveMs,
        true,
    );

    constructor(leaf: WorkspaceLeaf, plugin: GrundformPlugin) {
        super(leaf);
        this.plugin = plugin;
        // The keys work while the tab is active.
        const keys: [Modifier[], string, () => void][] = [
            [[], " ", () => (this.revealed ? this.answer(Rating.Good) : this.reveal())],
            ...kGrades.map(([rating], index): [Modifier[], string, () => void] => [
                [],
                String(index + 1),
                () => this.answer(rating),
            ]),
            [[], "ArrowLeft", () => this.browse(-1)],
            [[], "ArrowRight", () => this.browse(1)],
            [["Mod"], "Z", () => this.undo()],
        ];
        this.scope = new Scope(this.app.scope);
        for (const [modifiers, key, action] of keys) {
            this.scope.register(modifiers, key, this.key(action));
        }
    }

    getViewType(): string {
        return kStudyViewType;
    }

    getDisplayText(): string {
        return "grundform study";
    }

    getIcon(): string {
        return "graduation-cap";
    }

    async onOpen(): Promise<void> {
        // Edits of the note show once they stop for a moment. Answers given on another device come in when the tab
        // comes to the front and when Obsidian comes back to the foreground.
        this.registerEvent(
            this.app.vault.on("modify", (file) => {
                if (file.path === this.notePath()) {
                    this.noteChanged();
                }
            }),
        );
        this.registerEvent(
            this.app.workspace.on("active-leaf-change", (leaf) => {
                if (leaf === this.leaf) {
                    this.reloadIfStale();
                }
            }),
        );
        const doc = this.containerEl.ownerDocument;
        const resume = (): void => {
            if (doc.visibilityState === "visible" && this.app.workspace.getActiveViewOfType(StudyView) === this) {
                this.reloadIfStale();
            }
            // iOS may suspend Obsidian in the background before the row is saved.
            if (doc.visibilityState === "hidden") {
                this.saveBrowseRow.run();
            }
        };
        this.registerDomEvent(doc, "visibilitychange", resume);
        this.registerDomEvent(doc.defaultView ?? window, "focus", resume);
        // A dictionary note that is deleted or comes back is read again.
        const noteEvent = (file: TAbstractFile): void => {
            if (file.path === this.notePath()) {
                this.noteChanged();
            }
        };
        this.registerEvent(this.app.vault.on("create", noteEvent));
        this.registerEvent(this.app.vault.on("delete", noteEvent));
        this.registerDomEvent(this.contentEl, "pointerdown", () => {
            this.pointerDown = true;
        });
        const release = (): void => {
            this.pointerDown = false;
            if (this.renderOnRelease) {
                this.renderOnRelease = false;
                // After the click that follows the release.
                window.setTimeout(() => this.render(), 0);
            }
        };
        this.registerDomEvent(doc, "pointerup", release);
        this.registerDomEvent(doc, "pointercancel", release);
        const repeated = (event: MouseEvent): void => {
            if (event.detail <= 1) {
                this.dropRepeatedClicks = false;
            } else if (this.dropRepeatedClicks) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        this.registerDomEvent(this.contentEl, "mousedown", repeated, { capture: true });
        this.registerDomEvent(this.contentEl, "click", repeated, { capture: true });
        this.serial(() => this.reload(true));
        await this.pending;
    }

    async onClose(): Promise<void> {
        this.noteChanged.cancel();
        this.settingsChanged.cancel();
        this.saveBrowseRow.run();
        await this.pending;
    }

    // Reads the settings, the note and the answers again, for example after a change of the settings.
    refresh(): void {
        this.settingsChanged();
    }

    // Reads the answers again unless they were read just now, as when the tab comes to the front.
    reloadIfStale(): void {
        if (Date.now() - this.loadedAt > kFreshMs) {
            this.loadedAt = Date.now();
            this.serial(() => this.reload(true));
        }
    }

    private serial(task: () => Promise<void>): void {
        this.pending = this.pending.then(task).catch((error: unknown) => {
            console.error("grundform: study tab", error);
        });
    }

    private notePath(): string {
        return normalizePath(this.plugin.settings.dictionaryPath.trim());
    }

    // A key handler that leaves typing in a text field and Space on a focused button alone, and acts once for a
    // held key.
    private key(action: () => void): KeymapEventListener {
        return (event) => {
            const target = event.target as HTMLElement | null;
            const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
            if (typing || (event.key === " " && target?.tagName === "BUTTON")) {
                return true;
            }
            if (!event.repeat) {
                action();
            }
            return false;
        };
    }

    // Reads the dictionary note and, with answers set or on the first read, the answers of all devices.
    private async reload(answers: boolean): Promise<void> {
        let noNote = false;
        try {
            const dictionary = await this.plugin.dictionary.read();
            if (!dictionary) {
                noNote = true;
                throw new Error("Choose the dictionary note to study, or create one and save senses to it from cards.");
            }
            const languages = [...new Set(dictionaryLanguages(dictionary))];
            if (languages.length < 2) {
                throw new Error("The dictionary note needs entry columns of at least two languages.");
            }
            // The learner's own language, as on the cards.
            const own = this.plugin.nativeLanguage();
            const front = languages.includes(own) ? own : languages[0]!;
            const path = this.notePath();
            // Another dictionary note has other progress and other rows.
            const sameNote = this.data?.path === path;
            let progress = sameNote ? this.data?.progress : undefined;
            let unread = this.data?.unread ?? 0;
            if (answers || !progress) {
                ({ progress, unread } = await this.loadProgress(path));
                this.loadedAt = Date.now();
                await this.takeBrowseRow();
            }
            const rows = studyRows(dictionary);
            this.data = { path, start: dictionary.start, rows, languages, front, progress, unread };
            this.problem = "";
            // The card on screen stays, with the row as the note now has it, unless the note or the study language
            // has changed, the row no longer gives the card, or the card has been answered since, as on another
            // device.
            const card = this.card;
            const row = card && studiedRow(rows, card.row.number, front);
            const stays =
                card !== undefined &&
                row !== undefined &&
                sameNote &&
                card.from === front &&
                row.words.has(card.prompt) &&
                progress.get(card.row.number, card.direction, card.from)?.last === card.last;
            this.card = stays ? { ...card, row } : undefined;
        } catch (error) {
            this.data = undefined;
            this.problem = errorText(error);
            this.noNote = noNote;
            this.card = undefined;
        }
        if (!this.card) {
            this.revealed = false;
        }
        this.redraw();
    }

    // Draws the tab now, or once a held button is released.
    private redraw(): void {
        if (this.pointerDown) {
            this.renderOnRelease = true;
        } else {
            this.render();
        }
    }

    // Takes the row that Browse showed on another device if it was chosen there after the row here.
    private async takeBrowseRow(): Promise<void> {
        try {
            const browsed = await this.plugin.studyLog.readBrowseRow();
            if (browsed && browsed.time > this.browseTime) {
                this.browseNumber = browsed.row;
                this.browsePosition = -1;
                this.browseTime = browsed.time;
            }
        } catch (error) {
            console.warn("grundform: the row of Browse was not read", error);
        }
    }

    // The progress in the dictionary note from the answers of all devices.
    private async loadProgress(path: string): Promise<{ progress: Progress; unread: number }> {
        const read = await this.plugin.studyLog.read();
        return { progress: new Progress(forNote(read.entries, read.renames, path)), unread: read.unread };
    }

    // The answers of this tab that Undo can take back: those of the note and the study language on screen.
    private undoable(data: StudyData): Answer[] {
        return this.given.filter((answer) => answer.from === data.front && answer.note === data.path);
    }

    private render(): void {
        const root = this.contentEl;
        // The list of Browse drawn again keeps its place; drawn anew, it opens at the row shown last, and what replaces
        // it opens at the top.
        const listTop = root.querySelector(".gf-study-list") ? root.scrollTop : undefined;
        root.replaceChildren();
        root.classList.add("gf-study");
        const bar = add(root, "div", "gf-study-bar");
        const modes = add(bar, "div", "gf-study-modes");
        for (const [mode, label] of [
            ["learn", "Learn"],
            ["browse", "Browse"],
            ["flagged", "Flagged"],
        ] as const) {
            addButton(modes, mode === this.mode ? "gf-study-mode is-active" : "gf-study-mode", label, () => {
                this.mode = mode;
                this.dropRepeatedClicks = true;
                this.serial(() => this.reload(true));
            });
        }
        if (this.mode === "browse") {
            const toggle = addIconButton(
                modes,
                this.browseList ? "gf-study-list-toggle is-active" : "gf-study-list-toggle",
                this.browseList ? "Show one row in full" : "Show the rows as a list",
                kListIcon,
                () => {
                    this.browseList = !this.browseList;
                    this.dropRepeatedClicks = true;
                    this.render();
                },
            );
            toggle.setAttribute("aria-pressed", String(this.browseList));
        }
        const stats = add(bar, "div", "gf-muted gf-study-stats");
        const body = add(root, "div", "gf-study-body");
        if (!this.data) {
            const message = add(body, "div", "gf-study-message");
            add(message, "p", "", this.problem);
            // Settings saved with the new note redraw the tab.
            if (this.noNote) {
                const buttons = add(message, "div", "gf-study-choice");
                addButton(buttons, "", "Choose…", () => chooseDictionaryNote(this.app, this.plugin.dictionary));
                addButton(buttons, "", "Create…", () => createDictionaryNote(this.app, this.plugin.dictionary));
            }
            return;
        }
        if (this.data.unread > 0) {
            const one = this.data.unread === 1;
            const files = one ? "1 study file is" : `${this.data.unread} study files are`;
            const answers = one ? "its answers count" : "their answers count";
            add(body, "p", "gf-muted", `${files} not downloaded yet; ${answers} once the sync brings them.`);
        }
        if (this.mode === "learn") {
            this.renderLearn(body, stats, this.data);
        } else if (this.mode === "browse") {
            this.renderBrowse(body, stats, this.data);
        } else {
            this.renderFlagged(body, stats, this.data);
        }
        const list = body.querySelector(".gf-study-list");
        if (list) {
            if (listTop !== undefined) {
                root.scrollTop = listTop;
            } else {
                list.querySelector(".is-current")?.scrollIntoView({ block: "center" });
            }
        } else if (listTop !== undefined) {
            root.scrollTop = 0;
        }
    }

    private renderLearn(body: HTMLElement, stats: HTMLElement, data: StudyData): void {
        const now = Date.now();
        const queue = studyQueue(data.rows, data.progress, data.front, this.newPerDay(), now);
        const days = streak(data.progress, now);
        // Plain words rather than the terms of Anki: the cards that come back and the new cards of the day.
        stats.textContent = [
            `${queue.due} to repeat`,
            `${queue.fresh} new ${queue.fresh === 1 ? "card" : "cards"} left today`,
            `${queue.answeredToday} answered today`,
            ...(days > 0 ? [`${days} ${days === 1 ? "day" : "days"} in a row`] : []),
        ].join(" · ");
        this.card ??= queue.next;
        const card = this.card;
        if (!card) {
            const message = add(body, "div", "gf-study-message");
            add(message, "p", "", "No more cards for today.");
            add(message, "p", "gf-muted", totalsText(data));
            this.addFooter(body, data);
            return;
        }

        const view = add(body, "div", "gf-study-card");
        const meta = add(view, "div", "gf-muted gf-study-meta");
        add(meta, "span", "", `No. ${card.row.number}`);
        const frontName = languageName(card.from);
        add(meta, "span", "", card.direction === "forward" ? `From ${frontName}` : `To ${frontName}`);
        const progress = data.progress.get(card.row.number, card.direction, card.from);
        if (progress) {
            add(meta, "span", "", `${learnedPercent(progress)}%`);
        } else {
            add(meta, "span", "gf-study-new", "new");
        }
        this.addFlag(meta, data, card.row.number);
        // The word the card shows stands in its line of the row. Until the answer is shown, the other words keep their
        // places unseen, so that showing them moves nothing.
        this.addWords(view, card.row, card.from, { shown: card.prompt, hidden: !this.revealed });
        const dock = add(body, "div", "gf-study-dock");
        if (!this.revealed) {
            addButton(dock, "mod-cta gf-study-show", "Show answer", () => this.reveal());
            this.addFooter(dock, data);
            return;
        }
        const grades = add(dock, "div", "gf-study-grades");
        if (now - this.shownAt > kStaleMs || this.shownAt > now) {
            this.shownAt = now;
        }
        const outcomes = data.progress.preview(card, this.shownAt);
        for (const [rating, label] of kGrades) {
            const button = addButton(grades, `gf-grade gf-grade-${label.toLowerCase()}`, "", () => {
                if (Date.now() - this.revealedAt >= kRatingPauseMs) {
                    this.answer(rating);
                }
            });
            add(button, "span", "gf-grade-label", label);
            add(button, "span", "gf-grade-interval", formatInterval(outcomes.get(rating)! - this.shownAt));
        }
        this.addFooter(dock, data, card.row);
    }

    private renderBrowse(body: HTMLElement, stats: HTMLElement, data: StudyData): void {
        stats.textContent = totalsText(data);
        const rows = data.rows;
        if (rows.length === 0) {
            add(body, "p", "gf-study-message", "The dictionary note has no numbered rows.");
            return;
        }
        const index = this.browseIndex(rows);
        if (this.browseList) {
            this.addList(body, data, index);
            return;
        }
        const row = rows[index]!;
        this.addRow(body, data, row);
        const studied = isStudied(row, data.front);
        const forward = data.progress.get(row.number, "forward", data.front);
        const reverse = data.progress.get(row.number, "reverse", data.front);

        // The pad: the marks of the row over the arrows and the row number.
        const dock = add(body, "div", "gf-study-dock");
        const pad = add(dock, "div", "gf-study-pad");
        const marks = add(pad, "div", "gf-study-pad-marks");
        const reset = addButton(marks, "gf-study-reset", "Reset", () => this.markRow(row, "reset"));
        reset.disabled = !studied || (!forward && !reverse);
        reset.title = "Make both cards of the row new again";
        const known = forward?.known === true && reverse?.known === true;
        const knownButton = addButton(marks, known ? "gf-study-known is-active" : "gf-study-known", "Known", () =>
            this.markRow(row, "known"),
        );
        knownButton.disabled = !studied || known;
        knownButton.title = "Take the row out of study as learned";
        const nav = add(pad, "div", "gf-study-nav");
        addButton(nav, "gf-study-arrow", "‹", () => this.browse(-1)).disabled = index === 0;
        const position = add(nav, "span", "gf-study-position");
        const input = add(position, "input", "gf-study-number");
        input.type = "text";
        input.enterKeyHint = "go";
        input.value = String(row.number);
        input.setAttribute("aria-label", "Row number");
        // Anything but a number, an empty field included, keeps the row.
        input.addEventListener("change", () => {
            const text = input.value.trim();
            if (/^\d+$/.test(text)) {
                this.showRow(Number(text));
            } else {
                input.value = String(row.number);
            }
        });
        // Return leaves the field, which commits the number; the number pad of the iPhone has no Return key.
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                input.blur();
            }
        });
        add(position, "span", "gf-muted", `of ${Math.max(...rows.map((item) => item.number))}`);
        addButton(nav, "gf-study-arrow", "›", () => this.browse(1)).disabled = index === rows.length - 1;
        this.addFooter(dock, data, row);
    }

    // All rows as a list, one line each: the number with the flag of the row, its words in the order of the columns
    // and the learned percents of its two cards. A click on a line shows the row in full.
    private addList(parent: HTMLElement, data: StudyData, current: number): void {
        const table = add(parent, "table", "gf-study-list");
        const head = add(add(table, "thead", ""), "tr", "");
        add(head, "th", "gf-study-list-number", "No.");
        for (const language of data.languages) {
            addLanguageLabel(add(head, "th", ""), language, "");
        }
        const front = languageName(data.front);
        add(head, "th", "gf-study-list-learned", "%").title = `Learned, from ${front} / to ${front}`;
        const body = add(table, "tbody", "");
        data.rows.forEach((row, index) => {
            const line = add(body, "tr", index === current ? "is-current" : "");
            const number = add(line, "td", "gf-study-list-number", String(row.number));
            if (data.progress.isFlagged(row.number)) {
                addSvg(number, "0 0 24 24", "gf-study-list-flag", kFlagIcon);
            }
            for (const language of data.languages) {
                const word = row.words.get(language);
                const cell = add(line, "td", "");
                // The language lets a long word break at a syllable, with a hyphen.
                cell.lang = language;
                if (word) {
                    addLines(cell, word.entry);
                }
            }
            add(line, "td", "gf-study-list-learned", learnedText(data, row));
            line.addEventListener("click", () => this.showListedRow(row.number, index));
        });
    }

    // The flagged rows as Browse shows them, the latest flagged first; the number of a row shows it in Browse.
    private renderFlagged(body: HTMLElement, stats: HTMLElement, data: StudyData): void {
        // Of rows with the same number, the one that gives cards stands for the number, as in Learn.
        const rowOf = (number: number): StudyRow | undefined =>
            studiedRow(data.rows, number, data.front) ?? data.rows.find((row) => row.number === number);
        const rows = data.progress.flagged().flatMap((number) => rowOf(number) ?? []);
        stats.textContent = `${rows.length} flagged ${rows.length === 1 ? "row" : "rows"}`;
        if (rows.length === 0) {
            add(
                body,
                "p",
                "gf-study-message",
                "No flagged rows. The flag over a card in Learn or Browse flags its row.",
            );
            return;
        }
        for (const row of rows) {
            this.addRow(body, data, row, true);
        }
    }

    // A row as Browse shows it: its number and flag, its words and, for a row that gives cards, the state of its two
    // cards. In Flagged the number shows the row in Browse, and the words have no example buttons, as the tab keeps
    // the examples of one row.
    private addRow(parent: HTMLElement, data: StudyData, row: StudyRow, inFlagged = false): void {
        const view = add(parent, "div", inFlagged ? "gf-study-card gf-study-flagged" : "gf-study-card");
        const meta = add(view, "div", "gf-muted gf-study-meta");
        if (inFlagged) {
            const number = addButton(meta, "gf-study-link", `No. ${row.number}`, () =>
                this.showListedRow(row.number, data.rows.indexOf(row)),
            );
            number.title = "Show the row in Browse";
        } else {
            add(meta, "span", "", `No. ${row.number}`);
        }
        this.addFlag(meta, data, row.number);
        this.addWords(view, row, data.front, { examples: !inFlagged });
        if (isStudied(row, data.front)) {
            const now = Date.now();
            const frontName = languageName(data.front);
            const forward = data.progress.get(row.number, "forward", data.front);
            const reverse = data.progress.get(row.number, "reverse", data.front);
            const status = add(view, "div", "gf-muted gf-study-status");
            add(status, "div", "", `From ${frontName}: ${cardStatus(forward, now)}`);
            add(status, "div", "", `To ${frontName}: ${cardStatus(reverse, now)}`);
        }
    }

    // The button that flags the row, or takes its flag off.
    private addFlag(parent: HTMLElement, data: StudyData, row: number): void {
        const flagged = data.progress.isFlagged(row);
        const button = addIconButton(
            parent,
            flagged ? "gf-study-flag is-active" : "gf-study-flag",
            flagged ? "Unflag the row" : "Flag the row",
            kFlagIcon,
            () => this.flagRow(row, !flagged),
        );
        button.setAttribute("aria-pressed", String(flagged));
    }

    // The words of a row in the order of the columns, each a link to its full card; the word the card shows is in bold.
    // A word in another language than the one studied from gets a button that speaks it, and every word a button that
    // shows an example, unless examples is false. With hidden set, the other lines stand empty, as high as a word of
    // one line, so that only a word of several lines moves the lines below, and the shown word is no link, as its card
    // would give the answer away.
    private addWords(
        parent: HTMLElement,
        row: StudyRow,
        front: string,
        options: { shown?: string; hidden?: boolean; examples?: boolean } = {},
    ): void {
        const { shown, hidden = false } = options;
        const examples = options.examples === false ? undefined : this.examplesOf(row);
        const list = add(parent, "div", hidden ? "gf-study-words is-hidden" : "gf-study-words");
        for (const [language, word] of row.words) {
            const line = add(list, "div", language === shown ? "gf-study-line gf-study-shown" : "gf-study-line");
            addLanguageLabel(line, language, "");
            const text = add(line, "div", "gf-study-text");
            if (hidden && language !== shown) {
                // An unseen word of one line gives the height.
                add(text, "button", "gf-study-entry gf-study-hidden", "\u00a0");
                continue;
            }
            const query = lookupQuery(word.entry);
            let entry: HTMLButtonElement;
            if (hidden) {
                // Never focused, so that Space after a click on it still shows the answer.
                entry = add(text, "button", "gf-study-entry");
                entry.tabIndex = -1;
                entry.addEventListener("mousedown", (event) => event.preventDefault());
            } else {
                entry = addButton(text, "gf-study-entry", "", () => this.plugin.lookUp(query, language));
                entry.title = `Look up "${query}"`;
            }
            addLines(entry, word.entry);
            if (word.transcription) {
                addLines(add(text, "span", "gf-ipa"), word.transcription);
            }
            if (language !== front) {
                addSpeaker(text, word.entry, language, word.transcription);
            }
            if (examples) {
                this.addExample(text, examples, language, front);
            }
        }
    }

    // The examples of the row, kept while the tab shows the same row.
    private examplesOf(row: StudyRow): RowExamples {
        const words: RowWords = [...row.words].map(([language, word]) => [language, word.entry] as const);
        const key = JSON.stringify(words);
        if (this.rowExamples?.key !== key) {
            this.rowExamples = {
                words,
                key,
                open: new Set(),
                sentences: this.plugin.examples.stored(words),
                loading: false,
            };
        }
        return this.rowExamples;
    }

    // A button that shows the example of a word under it, and hides it again. The first example of a row asks the
    // model for the sentences of all its languages, so that the others show at once.
    private addExample(parent: HTMLElement, examples: RowExamples, language: string, front: string): void {
        const open = examples.open.has(language);
        const title = open ? "Hide the example" : "Show an example";
        const button = addIconButton(
            parent,
            open ? "gf-study-examples is-active" : "gf-study-examples",
            title,
            kExampleIcon,
            () => this.toggleExample(examples, language),
        );
        button.setAttribute("aria-expanded", String(open));
        if (!open) {
            return;
        }
        const block = add(parent, "div", "gf-study-example");
        const sentence = examples.sentences?.find((item) => item.language === language && item.text);
        if (!sentence) {
            const message = examples.loading
                ? "Writing an example…"
                : (examples.error ?? "No example in this language.");
            add(block, "span", "gf-study-example-note", message);
            return;
        }
        add(block, "span", "", sentence.text);
        if (language !== front) {
            block.appendChild(block.ownerDocument.createTextNode(" "));
            addSpeaker(block, sentence.text, language);
        }
    }

    private toggleExample(examples: RowExamples, language: string): void {
        if (examples.open.delete(language)) {
            this.render();
            return;
        }
        examples.open.add(language);
        if (!examples.sentences && !examples.loading) {
            examples.loading = true;
            examples.error = undefined;
            this.plugin
                .rowExamples(examples.words)
                .then(
                    (sentences) => {
                        examples.sentences = sentences;
                    },
                    (error: unknown) => {
                        examples.error = `No example: ${errorText(error)}`;
                    },
                )
                .finally(() => {
                    examples.loading = false;
                    if (this.rowExamples === examples) {
                        this.redraw();
                    }
                });
        }
        this.render();
    }

    private addFooter(parent: HTMLElement, data: StudyData, row?: StudyRow): void {
        const footer = add(parent, "div", "gf-study-footer");
        if (this.mode === "learn" && this.undoable(data).length > 0) {
            addButton(footer, "gf-study-link", "Undo", () => this.undo());
        }
        if (row) {
            addButton(footer, "gf-study-link", "Open the row in the note", () => {
                this.openRow(data, row).catch((error: unknown) => {
                    new Notice(`grundform: ${errorText(error)}`);
                });
            });
        }
    }

    private newPerDay(): number {
        const value = this.plugin.settings.newWordsPerDay;
        return Number.isInteger(value) && value >= 0 ? value : 10;
    }

    private reveal(): void {
        if (this.mode === "learn" && this.card && !this.revealed) {
            this.revealed = true;
            this.shownAt = Date.now();
            this.revealedAt = this.shownAt;
            this.render();
        }
    }

    private answer(rating: Grade): void {
        const card = this.card;
        if (this.mode !== "learn" || !card || !this.revealed) {
            return;
        }
        const data = this.data;
        if (!data) {
            return;
        }
        // The answer takes the time the answer was shown, so that the intervals on the buttons are the ones applied,
        // unless the card was put aside for a while or the clock has been set back.
        const now = Date.now();
        const time = now - this.shownAt > kStaleMs || this.shownAt > now ? now : this.shownAt;
        const answer: Answer = {
            time,
            offset: zoneOffset(time),
            row: card.row.number,
            from: card.from,
            direction: card.direction,
            rating,
            note: data.path,
        };
        this.serial(async () => {
            // An earlier answer or a reload may have taken the card away since the key press. A reload that kept the
            // card, as when the tab comes to the front with the press, leaves the answer to the data it read.
            const current = this.data;
            if (!current || current.path !== data.path || !this.card || !sameCard(this.card, card) || !this.revealed) {
                return;
            }
            try {
                await this.plugin.studyLog.append(answer);
                current.progress.add(answer);
                this.given.push(answer);
                this.card = undefined;
                this.revealed = false;
            } catch (error) {
                new Notice(`grundform: the answer was not saved: ${errorText(error)}`);
            }
            this.render();
        });
    }

    // Takes back the last answer of this tab for the current study language and shows its card again.
    private undo(): void {
        if (this.mode !== "learn") {
            return;
        }
        this.serial(async () => {
            const data = this.data;
            const answer = data && this.undoable(data).pop();
            if (!data || !answer) {
                return;
            }
            try {
                await this.plugin.studyLog.removeLast(answer);
            } catch (error) {
                // An answer that is no longer in the file, as after a reset of the study folder, cannot be undone.
                this.given.splice(this.given.lastIndexOf(answer), 1);
                new Notice(`grundform: ${errorText(error)}`);
                this.render();
                return;
            }
            this.given.splice(this.given.lastIndexOf(answer), 1);
            // The answers in memory without the removed one, and then those of all devices again. A read since the
            // answer holds a copy of it, so the answer is found by its line.
            const line = serialize(answer);
            data.progress = new Progress([
                ...data.progress.answers.filter((item) => serialize(item) !== line),
                ...data.progress.marks,
                ...data.progress.flags,
            ]);
            try {
                ({ progress: data.progress, unread: data.unread } = await this.loadProgress(data.path));
            } catch (error) {
                new Notice(`grundform: the answers were not read again: ${errorText(error)}`);
            }
            const row = studiedRow(data.rows, answer.row, data.front);
            const progress = data.progress.get(answer.row, answer.direction, answer.from);
            this.card = row ? studyCard(row, answer.direction, answer.from, progress, Date.now()) : undefined;
            this.revealed = false;
            this.render();
        });
    }

    // Marks a row in Browse as known or as new again, for both of its cards in the study language.
    private markRow(row: StudyRow, kind: Mark["mark"]): void {
        this.serial(async () => {
            const data = this.data;
            if (!data || !isStudied(row, data.front)) {
                return;
            }
            const time = Date.now();
            const mark: Mark = {
                time,
                offset: zoneOffset(time),
                row: row.number,
                from: data.front,
                mark: kind,
                note: data.path,
            };
            try {
                await this.plugin.studyLog.append(mark);
                data.progress.add(mark);
                // An answer shown before the mark is written after it, and reading the file of this device brings its
                // time up to the mark's; the buttons count from the mark's time instead, so that they keep their fuzz.
                this.shownAt = Math.max(this.shownAt, time);
                // Learn picks its next card anew rather than show the row.
                if (this.card?.row.number === row.number && this.card.from === data.front) {
                    this.card = undefined;
                    this.revealed = false;
                }
            } catch (error) {
                new Notice(`grundform: the mark was not saved: ${errorText(error)}`);
            }
            this.render();
        });
    }

    // Flags the row for Flagged, or takes its flag off.
    private flagRow(row: number, flag: boolean): void {
        this.serial(async () => {
            const data = this.data;
            if (!data || data.progress.isFlagged(row) === flag) {
                return;
            }
            const time = Date.now();
            const entry: Flag = { time, offset: zoneOffset(time), row, flag, note: data.path };
            try {
                await this.plugin.studyLog.append(entry);
                data.progress.add(entry);
            } catch (error) {
                new Notice(`grundform: the flag was not saved: ${errorText(error)}`);
            }
            this.render();
        });
    }

    // The position of the row that Browse shows: the remembered position while it holds the remembered number, or
    // else the first row with that number, the first row with a higher number, or the last row.
    private browseIndex(rows: readonly StudyRow[]): number {
        if (rows[this.browsePosition]?.number === this.browseNumber) {
            return this.browsePosition;
        }
        const exact = rows.findIndex((row) => row.number === this.browseNumber);
        const index = exact >= 0 ? exact : rows.findIndex((row) => row.number > this.browseNumber);
        return index >= 0 ? index : rows.length - 1;
    }

    private browse(offset: number): void {
        const rows = this.data?.rows;
        if (this.mode !== "browse" || this.browseList || !rows || rows.length === 0) {
            return;
        }
        const index = Math.min(rows.length - 1, Math.max(0, this.browseIndex(rows) + offset));
        this.showRow(rows[index]!.number, index);
    }

    // Shows a line of the list of Browse or of Flagged in full.
    private showListedRow(number: number, position: number): void {
        this.mode = "browse";
        this.browseList = false;
        this.dropRepeatedClicks = true;
        this.showRow(number, position);
    }

    // Shows the row and saves it for the other devices.
    private showRow(number: number, position = -1): void {
        this.browseNumber = number;
        this.browsePosition = position;
        this.browseTime = Date.now();
        this.saveBrowseRow();
        this.render();
    }

    // Opens the dictionary note at the row, in a tab that shows the note already or in a new tab. Live Preview and
    // reading mode draw the table as one block and scroll only as far as its start or end, so the row they draw is
    // scrolled to the middle of the tab.
    private async openRow(data: StudyData, row: StudyRow): Promise<void> {
        if (this.opening) {
            return;
        }
        this.opening = true;
        try {
            await this.showRowInNote(data, row);
        } finally {
            this.opening = false;
        }
    }

    private async showRowInNote(data: StudyData, row: StudyRow): Promise<void> {
        const file = this.app.vault.getFileByPath(data.path);
        if (!file) {
            new Notice(`grundform: ${data.path} does not exist.`);
            return;
        }
        const workspace = this.app.workspace;
        // A tab restored at startup holds a placeholder view until it is shown, so the tab is found by its state and
        // revealed, which loads the view with the mode the tab had.
        const found = workspace
            .getLeavesOfType("markdown")
            .find((item) => item.getViewState().state?.file === file.path);
        let leaf: WorkspaceLeaf;
        if (found) {
            await workspace.revealLeaf(found);
            workspace.setActiveLeaf(found, { focus: !Platform.isMobile });
            leaf = found;
        } else {
            leaf = workspace.getLeaf("tab");
            await leaf.openFile(file, { active: true });
        }
        const view = leaf.view;
        if (!(view instanceof MarkdownView)) {
            return;
        }
        let line = data.start + 2 + row.index;
        if (view.getMode() === "source") {
            // The line comes from the note as saved; an edit the editor has not saved yet can move the row, which is
            // then looked for near its line.
            const editor = view.editor;
            const holdsRow = (index: number): boolean =>
                index >= 0 && index < editor.lineCount() && splitRow(editor.getLine(index))[0] === String(row.number);
            if (!holdsRow(line)) {
                const near = [1, -1, 2, -2, 3, -3].map((offset) => line + offset).find(holdsRow);
                line = near ?? line;
            }
            // The cursor goes into the first cell of the row, ready for a correction: Live Preview moves a cursor
            // outside the cells to the last row. On a phone, a cursor in a cell opens the keyboard over the note,
            // so the cursor stays where it is.
            const position = { line, ch: Math.max(0, editor.getLine(line).search(/[^|\s]/)) };
            if (!Platform.isMobile) {
                editor.setCursor(position);
            }
            if (view.getState().source === true) {
                // The editor scrolls by estimated heights of the lines, which the long lines of the table exceed, so
                // the scroll is repeated until the lines it draws are measured and the position settles.
                for (let attempt = 0; attempt < 6; attempt++) {
                    const before = editor.getScrollInfo().top;
                    editor.scrollIntoView({ from: position, to: position }, true);
                    await sleep(100);
                    if (editor.getScrollInfo().top === before) {
                        return;
                    }
                }
                return;
            }
            // Live Preview draws only the lines near the visible part, so it scrolls to the table first.
            editor.scrollIntoView({ from: position, to: position }, true);
        } else {
            // The scroll by line, not the highlight that goes with it: reading mode would flash the whole table.
            view.previewMode.applyScroll(line);
        }
        const drawn = await drawnRow(view, row);
        if (!drawn) {
            new Notice(`grundform: row ${row.number} was not found in the note.`);
            return;
        }
        // The text above the table is still being measured in a tab that has just opened, so the scroll is repeated.
        for (let attempt = 0; attempt < 3; attempt++) {
            drawn.scrollIntoView({ block: "center" });
            await sleep(150);
        }
    }
}
