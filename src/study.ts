// Learning the dictionary with spaced repetition. Each row gives two cards: the forward card shows the entry of the
// front language and asks for the rest of the row, and the reverse card shows the entry of another language and
// asks for the rest of the row, the front language included. The schedule of a card is FSRS, replayed from the
// answers in time order, so the answers, together with the marks that Browse sets and the flags, are the only stored
// state.

import {
    type AbstractScheduler,
    type Card,
    createEmptyCard,
    fsrs,
    type Grade,
    Grades,
    State,
    StrategyMode,
} from "ts-fsrs";
import type { Dictionary } from "./dictionary.ts";

export type Direction = "forward" | "reverse";

export interface Answer {
    // Milliseconds since 1970.
    time: number;
    row: number;
    // The front language of the card. Cards from another front language are other cards.
    from: string;
    direction: Direction;
    // 1 Again, 2 Hard, 3 Good, 4 Easy.
    rating: Grade;
    // The vault path of the dictionary note, or "" for an answer written before the note was recorded, which counts
    // for every note.
    note: string;
    // The offset of the time zone of the device from UTC at the time, in minutes, such as 60 in Berlin in winter, so
    // that the answer keeps its study day wherever the log is read. Missing in an answer written before the offset
    // was recorded, which takes the time zone of the device that reads it.
    offset?: number;
}

// A mark set on a row in Browse, for both of its cards of a front language: "known" takes them out of study as
// learned, and "reset" makes them new again.
export interface Mark {
    time: number;
    row: number;
    from: string;
    mark: "known" | "reset";
    note: string;
    offset?: number;
}

// A flag set on a row or taken off, for every language: a flagged row shows in Flagged. It leaves the cards alone.
export interface Flag {
    time: number;
    row: number;
    flag: boolean;
    note: string;
    offset?: number;
}

// An answer, a mark or a flag: a line of the study log that counts for a row.
export type StudyEntry = Answer | Mark | Flag;

export function isMark(entry: StudyEntry): entry is Mark {
    return "mark" in entry;
}

export function isFlag(entry: StudyEntry): entry is Flag {
    return "flag" in entry;
}

// A rename or move of the dictionary note in Obsidian, so that the answers, marks and flags given under the old path
// count for the new one.
export interface NoteRename {
    time: number;
    // The old path.
    note: string;
    // The new path.
    renamed: string;
}

// The answers, marks and flags that count for a dictionary note: those given under its path, those given under an
// earlier path of it, and those written before the note was recorded. An entry follows only the renames after it,
// since another note may take the old path later, such as a new note with the default name.
export function forNote(entries: readonly StudyEntry[], renames: readonly NoteRename[], path: string): StudyEntry[] {
    const sorted = [...renames].sort((a, b) => a.time - b.time);
    const pathNow = (entry: StudyEntry): string => {
        let note = entry.note;
        for (const rename of sorted) {
            if (rename.time >= entry.time && rename.note === note) {
                note = rename.renamed;
            }
        }
        return note;
    };
    return entries.filter((entry) => entry.note === "" || pathNow(entry) === path);
}

export interface StudyWord {
    entry: string;
    transcription: string;
    // Another numbered row shows the same entry in this language, so the entry alone does not tell which row a card
    // asks for, as German "bitte" in the rows for "пожалуйста" said to "вы" and to "ты".
    shared: boolean;
}

export interface StudyRow {
    number: number;
    // The position of the row in the table, which gives its line in the note.
    index: number;
    // The words of the languages that have an entry in the row, in column order.
    words: Map<string, StudyWord>;
}

export interface CardProgress {
    card: Card;
    // The study days of the first and the last answer or mark, each in the time zone of the device that gave it.
    firstDay: number;
    lastDay: number;
    // The time of the last answer or mark.
    last: number;
    // The number of study days with an answer.
    days: number;
    // Marked as known in Browse: out of study and counted as known until an answer or a reset.
    known?: boolean;
}

export interface StudyCard {
    row: StudyRow;
    direction: Direction;
    from: string;
    // The language whose entry the card shows.
    prompt: string;
    // When the card was chosen, the time of its last answer or mark, to notice an answer given since on another device.
    last?: number;
}

export interface StudyQueue {
    // The card to show now, if any.
    next?: StudyCard;
    // Cards due today, those in their learning steps included, and new cards left for today.
    due: number;
    fresh: number;
    answeredToday: number;
}

export interface StudyTotals {
    words: number;
    // Rows whose two cards have left the learning steps.
    review: number;
    // Rows marked as known.
    known: number;
    // The other rows answered at least once.
    learning: number;
}

// The fuzz spreads the reviews of words learned on the same day over neighbouring days. Its seed comes from the
// card and the time of the answer, so a replay gives the same dates. ts-fsrs gets the time as toScheduler moves it
// by the time zone of the device, but time zones differ by whole quarters of an hour, so the seed takes the time
// within its quarter of an hour, which is the same in every zone.
const kQuarterHourMs = 15 * 60_000;

function zoneFreeSeed(this: AbstractScheduler): string {
    // The typings keep these fields protected, though a seed strategy is there to read them.
    const { review_time, current } = this as unknown as { review_time: Date; current: Card };
    return `${review_time.getTime() % kQuarterHourMs}_${current.reps}_${current.difficulty * current.stability}`;
}

const kScheduler = fsrs({ enable_fuzz: true }).useStrategy(StrategyMode.SEED, zoneFreeSeed);

const kDayMs = 24 * 3_600_000;
// The stability that counts as 100% learned, in days.
const kLearnedDays = 365;
// A study day starts at 4:00 local time, so a session after midnight still belongs to the evening before.
const kDayStartHour = 4;
// When no other card is left, a card in its learning steps comes up to this much early.
const kLearnAheadMs = 20 * 60_000;

// The offset of the time zone of this device from UTC at a moment, in minutes: 60 in Berlin in winter.
export function zoneOffset(time: number): number {
    return -new Date(time).getTimezoneOffset();
}

// ts-fsrs counts the days between two reviews by their UTC dates, which in Germany change at 1:00 or 2:00 local
// time. The times it gets are moved so that their UTC date is the study day, and the due times it gives are moved
// back, so that it counts study days. A time moves by the offset that its entry recorded, or else by the time zone
// of this device.
function toScheduler(time: number, offset = zoneOffset(time)): Date {
    return new Date(time + offset * 60_000 - kDayStartHour * 3_600_000);
}

// The study day of a time that toScheduler moved, as days since 1970.
function schedulerDay(date: Date): number {
    return Math.floor(date.getTime() / kDayMs);
}

// The study day of a moment as days since 1970, in the time zone of its offset or else of this device.
function studyDay(time: number, offset?: number): number {
    return schedulerDay(toScheduler(time, offset));
}

// The end of the study day of a moment: 4:00 of the next local date.
function dayEnd(time: number): number {
    return fromScheduler(new Date((studyDay(time) + 1) * kDayMs));
}

function fromScheduler(date: Date): number {
    const local = date.getTime() + kDayStartHour * 3_600_000;
    // The offset of the time itself, found in two steps, since a change of the clock may lie in between.
    const guess = local + new Date(local).getTimezoneOffset() * 60_000;
    return local + new Date(guess).getTimezoneOffset() * 60_000;
}

// When a card is due, in real time.
function dueTime(progress: CardProgress): number {
    return fromScheduler(progress.card.due);
}

function cardKey(row: number, direction: Direction, from: string): string {
    return `${row}:${direction}:${from}`;
}

function inLearningSteps(card: Card): boolean {
    return card.state === State.Learning || card.state === State.Relearning;
}

// An entry as a card shows it: each line of a cell trimmed.
function shownEntry(entry: string): string {
    return entry
        .split(/<br\s*\/?>/i)
        .map((part) => part.trim().replace(/\s+/g, " "))
        .join("\n");
}

function unescapeCell(text: string): string {
    return text.replace(/\\\|/g, "|");
}

// The numbered rows of the dictionary with their entries and transcriptions, where escaped pipes become pipes.
export function studyRows(dictionary: Dictionary): StudyRow[] {
    const transcriptions = new Map<string, number>();
    dictionary.columns.forEach((column, index) => {
        if (column.kind === "transcription") {
            transcriptions.set(column.language!, index);
        }
    });
    const rows: StudyRow[] = [];
    dictionary.rows.forEach((cells, index) => {
        if (!/^\d+$/.test(cells[0] ?? "")) {
            return;
        }
        const words = new Map<string, StudyWord>();
        dictionary.columns.forEach((column, columnIndex) => {
            const entry = unescapeCell(cells[columnIndex] ?? "");
            if (column.kind !== "entry" || !entry || words.has(column.language!)) {
                return;
            }
            const transcription = unescapeCell(cells[transcriptions.get(column.language!) ?? -1] ?? "");
            words.set(column.language!, { entry, transcription, shared: false });
        });
        rows.push({ number: Number(cells[0]), index, words });
    });
    const key = (language: string, word: StudyWord): string => `${language}\n${shownEntry(word.entry)}`;
    const counts = new Map<string, number>();
    for (const row of rows) {
        for (const [language, word] of row.words) {
            counts.set(key(language, word), (counts.get(key(language, word)) ?? 0) + 1);
        }
    }
    for (const row of rows) {
        for (const [language, word] of row.words) {
            word.shared = counts.get(key(language, word))! > 1;
        }
    }
    return rows;
}

// A row gives cards when it has an entry in the front language and in at least one other language.
export function isStudied(row: StudyRow, front: string): boolean {
    return row.words.has(front) && row.words.size >= 2;
}

// The row of a number that gives cards: of rows with the same number, the first one that gives cards.
export function studiedRow(rows: readonly StudyRow[], number: number, front: string): StudyRow | undefined {
    return rows.find((row) => row.number === number && isStudied(row, front));
}

// The rows that give cards, in the order of their numbers. Of rows with the same number, the first one that gives
// cards counts.
function studiedRows(rows: readonly StudyRow[], front: string): StudyRow[] {
    const numbers = new Set<number>();
    return [...rows]
        .sort((a, b) => a.number - b.number)
        .filter((row) => {
            if (!isStudied(row, front) || numbers.has(row.number)) {
                return false;
            }
            numbers.add(row.number);
            return true;
        });
}

// The card of a row. A reverse card shows the other languages of the row in turn, the next one on each study day
// with an answer, and neighbouring rows start from different languages. It leaves out a word that another row shows
// as well, which would not tell the row it asks for, unless every other word of the row is shared.
export function studyCard(
    row: StudyRow,
    direction: Direction,
    from: string,
    progress: CardProgress | undefined,
    now: number,
): StudyCard {
    const others = [...row.words.keys()].filter((language) => language !== from);
    const distinct = others.filter((language) => !row.words.get(language)!.shared);
    const prompts = distinct.length > 0 ? distinct : others;
    // Today does not count, so the language stays the same through the learning steps of a day.
    const days = progress ? progress.days - (progress.lastDay === studyDay(now) ? 1 : 0) : 0;
    const prompt = direction === "forward" ? from : prompts[(row.number + days) % prompts.length]!;
    return { row, direction, from, prompt, ...(progress ? { last: progress.last } : {}) };
}

// The moment in scheduler time that a review of the card at a time counts at. Answers of devices in different time
// zones may fall on study days out of order, and ts-fsrs takes no review before the previous one.
function reviewTime(time: number, offset: number | undefined, progress: CardProgress | undefined): Date {
    const moved = toScheduler(time, offset);
    const previous = progress?.card.last_review;
    return previous && previous.getTime() > moved.getTime() ? previous : moved;
}

// The cards of all rows as the answers and marks so far leave them, and the flagged rows.
export class Progress {
    private readonly cards = new Map<string, CardProgress>();
    // The flagged rows by number, with the time of the flag.
    private readonly flaggedAt = new Map<number, number>();
    // In the order they were added: time order on a replay; an answer given in the tab comes after the answers read
    // before it.
    readonly answers: Answer[] = [];
    readonly marks: Mark[] = [];
    readonly flags: Flag[] = [];

    constructor(entries: readonly StudyEntry[] = []) {
        for (const entry of [...entries].sort((a, b) => a.time - b.time)) {
            this.add(entry);
        }
    }

    get(row: number, direction: Direction, from: string): CardProgress | undefined {
        return this.cards.get(cardKey(row, direction, from));
    }

    add(entry: StudyEntry): void {
        if (isFlag(entry)) {
            this.addFlag(entry);
            return;
        }
        if (isMark(entry)) {
            this.addMark(entry);
            return;
        }
        const answer = entry;
        this.endKnown(answer.row, answer.from);
        const key = cardKey(answer.row, answer.direction, answer.from);
        const progress = this.cards.get(key);
        // The clock of this device may lag behind that of the device that gave the previous answer: an answer never
        // goes back before the previous one.
        const time = Math.max(answer.time, progress?.last ?? answer.time);
        const at = reviewTime(time, answer.offset, progress);
        const day = schedulerDay(at);
        const card = kScheduler.next(progress?.card ?? createEmptyCard(at), at, answer.rating);
        this.cards.set(key, {
            card: card.card,
            firstDay: progress?.firstDay ?? day,
            lastDay: day,
            last: time,
            days: (progress?.days ?? 0) + (!progress || day !== progress.lastDay ? 1 : 0),
        });
        this.answers.push(answer);
    }

    // An answer, which another device may give after a Known mark, ends the mark on both cards of the row: a card
    // goes back to the schedule it had, or becomes new again if it had no answer.
    private endKnown(row: number, from: string): void {
        for (const direction of ["forward", "reverse"] as const) {
            const key = cardKey(row, direction, from);
            const progress = this.cards.get(key);
            if (progress?.known && progress.card.reps === 0) {
                this.cards.delete(key);
            } else if (progress?.known) {
                delete progress.known;
            }
        }
    }

    // A known card keeps its schedule, so an answer given to it later goes on from there.
    private addMark(mark: Mark): void {
        for (const direction of ["forward", "reverse"] as const) {
            const key = cardKey(mark.row, direction, mark.from);
            const progress = this.cards.get(key);
            if (mark.mark === "reset") {
                this.cards.delete(key);
            } else {
                const time = Math.max(mark.time, progress?.last ?? mark.time);
                const day = Math.max(studyDay(time, mark.offset), progress?.lastDay ?? -Infinity);
                this.cards.set(key, {
                    card: progress?.card ?? createEmptyCard(toScheduler(time, mark.offset)),
                    firstDay: progress?.firstDay ?? day,
                    lastDay: day,
                    last: time,
                    days: progress?.days ?? 0,
                    known: true,
                });
            }
        }
        this.marks.push(mark);
    }

    private addFlag(flag: Flag): void {
        if (flag.flag) {
            this.flaggedAt.set(flag.row, flag.time);
        } else {
            this.flaggedAt.delete(flag.row);
        }
        this.flags.push(flag);
    }

    isFlagged(row: number): boolean {
        return this.flaggedAt.has(row);
    }

    // The numbers of the flagged rows, the latest flagged first.
    flagged(): number[] {
        return [...this.flaggedAt].sort((a, b) => b[1] - a[1]).map(([row]) => row);
    }

    // The due time that each rating of the card would give at a moment, as add() would apply it.
    preview(card: StudyCard, time: number): Map<Grade, number> {
        const progress = this.get(card.row.number, card.direction, card.from);
        const at = reviewTime(Math.max(time, progress?.last ?? time), undefined, progress);
        const outcomes = kScheduler.repeat(progress?.card ?? createEmptyCard(at), at);
        return new Map(Grades.map((grade) => [grade, fromScheduler(outcomes[grade].card.due)]));
    }

    // The number of new cards of a direction first answered on the study day of a moment.
    startedOn(time: number, direction: Direction, from: string): number {
        const day = studyDay(time);
        let count = 0;
        for (const [key, progress] of this.cards) {
            if (key.endsWith(`:${direction}:${from}`) && !progress.known && progress.firstDay === day) {
                count++;
            }
        }
        return count;
    }
}

// The cards for now, in this order: cards in their learning steps that are due, cards due today, new reverse
// cards, new forward cards, and then cards in their learning steps due within the next 20 minutes. Once a new card
// of the day has been answered, the new cards left come before the learning steps, so that the new words of a day
// follow one another, also after a break.
// A row shows at most one of its cards a day apart from learning steps, so a forward card does not give away the
// answer of its reverse card, and while one card of a row is in its learning steps the other waits, also when the
// steps began on an earlier day. A new reverse card comes no earlier than the day after its forward card.
// Each day takes up to newPerDay new cards, forward and reverse together.
export function studyQueue(
    rows: readonly StudyRow[],
    progress: Progress,
    front: string,
    newPerDay: number,
    now: number,
): StudyQueue {
    const today = studyDay(now);
    const end = dayEnd(now);
    const answeredToday = progress.answers.filter((answer) => studyDay(answer.time, answer.offset) === today).length;
    const learningNow: [number, StudyCard][] = [];
    const learningSoon: [number, StudyCard][] = [];
    // Cards in their learning steps due later today, which the count of the day includes.
    let learningLater = 0;
    const reviews: [number, StudyCard][] = [];
    const newForward: StudyCard[] = [];
    const newReverse: StudyCard[] = [];

    for (const row of studiedRows(rows, front)) {
        const forward = progress.get(row.number, "forward", front);
        const reverse = progress.get(row.number, "reverse", front);
        if (forward?.known || reverse?.known) {
            continue;
        }
        const answered = [forward, reverse].some(
            (item) => item && (item.lastDay === today || inLearningSteps(item.card)),
        );
        let review: [number, StudyCard] | undefined;
        for (const [direction, item] of [
            ["forward", forward],
            ["reverse", reverse],
        ] as const) {
            if (!item) {
                continue;
            }
            const dueAt = dueTime(item);
            const card = studyCard(row, direction, front, item, now);
            if (inLearningSteps(item.card)) {
                if (dueAt <= now) {
                    learningNow.push([dueAt, card]);
                } else if (dueAt <= now + kLearnAheadMs && dueAt < end) {
                    learningSoon.push([dueAt, card]);
                } else if (dueAt < end) {
                    learningLater++;
                }
            } else if (item.card.state === State.Review && dueAt < end && !answered && (!review || dueAt < review[0])) {
                review = [dueAt, card];
            }
        }
        if (review) {
            reviews.push(review);
        } else if (!answered && !forward) {
            newForward.push(studyCard(row, "forward", front, undefined, now));
        } else if (!answered && forward && !reverse && forward.firstDay < today) {
            newReverse.push(studyCard(row, "reverse", front, undefined, now));
        }
    }

    const byTime = (items: [number, StudyCard][]): StudyCard[] =>
        items.sort((a, b) => a[0] - b[0]).map(([, card]) => card);
    // The new cards of the day share one limit. They are taken from both kinds in turn, counting those started
    // today, so that a day brings new words as well as the first reverse cards of words started before.
    let forwardCount = progress.startedOn(now, "forward", front);
    let reverseCount = progress.startedOn(now, "reverse", front);
    const newStarted = forwardCount + reverseCount > 0;
    let forwardTaken = 0;
    let reverseTaken = 0;
    while (forwardCount + reverseCount < newPerDay) {
        const reverseLeft = reverseTaken < newReverse.length;
        const forwardLeft = forwardTaken < newForward.length;
        if (reverseLeft && (reverseCount <= forwardCount || !forwardLeft)) {
            reverseTaken++;
            reverseCount++;
        } else if (forwardLeft) {
            forwardTaken++;
            forwardCount++;
        } else {
            break;
        }
    }
    const fresh = [...newReverse.slice(0, reverseTaken), ...newForward.slice(0, forwardTaken)];
    const queue = newStarted
        ? [...byTime(reviews), ...fresh, ...byTime(learningNow), ...byTime(learningSoon)]
        : [...byTime(learningNow), ...byTime(reviews), ...fresh, ...byTime(learningSoon)];
    return {
        ...(queue[0] ? { next: queue[0] } : {}),
        due: learningNow.length + learningSoon.length + learningLater + reviews.length,
        fresh: fresh.length,
        answeredToday,
    };
}

export function studyTotals(rows: readonly StudyRow[], progress: Progress, front: string): StudyTotals {
    const totals: StudyTotals = { words: 0, review: 0, known: 0, learning: 0 };
    for (const row of studiedRows(rows, front)) {
        totals.words++;
        const cards = [progress.get(row.number, "forward", front), progress.get(row.number, "reverse", front)];
        if (cards.every((item) => item?.known)) {
            totals.known++;
        } else if (cards.every((item) => item?.card.state === State.Review)) {
            totals.review++;
        } else if (cards.some((item) => item)) {
            totals.learning++;
        }
    }
    return totals;
}

// The number of study days in a row with answers, up to today, or up to yesterday while today has none yet.
export function streak(progress: Progress, now: number): number {
    const days = new Set(progress.answers.map((answer) => studyDay(answer.time, answer.offset)));
    let day = studyDay(now);
    if (!days.has(day)) {
        day--;
    }
    let count = 0;
    while (days.has(day - count)) {
        count++;
    }
    return count;
}

// How well a card is learned, from 0 to 100: its stability, the time after which the chance to recall it falls to
// 90%, on a scale where a year is 100% and each doubling of the time adds about as much, as the intervals of the
// schedule grow by multiples. A week is 35%, a month 58%.
export function learnedPercent(progress: CardProgress): number {
    return Math.min(100, Math.round((100 * Math.log1p(progress.card.stability)) / Math.log1p(kLearnedDays)));
}

// "new", "known", or how well the card is learned and when it is due: "58%, holds 1 month, due in 3 days",
// "3%, holds 5 hours, learning, due now" and the like.
export function cardStatus(progress: CardProgress | undefined, now: number): string {
    if (!progress) {
        return "new";
    }
    if (progress.known) {
        return "known";
    }
    const dueAt = dueTime(progress);
    const learning = inLearningSteps(progress.card);
    // Learn takes a card out of its learning steps at any time of the study day it is due on.
    const due = dueAt <= now || (!learning && dueAt < dayEnd(now));
    const when = due ? "due now" : `due in ${formatInterval(dueAt - now, true)}`;
    const learned = `${learnedPercent(progress)}%, holds ${formatInterval(progress.card.stability * kDayMs, true)}`;
    return learning ? `${learned}, learning, ${when}` : `${learned}, ${when}`;
}

// An interval in the largest unit that fits: "10m", "3d", "1.5mo" or, spelled out, "10 minutes", "3 days".
export function formatInterval(ms: number, long = false): string {
    const units: [limit: number, size: number, short: string, name: string][] = [
        [60, 1, "m", "minute"],
        [24 * 60, 60, "h", "hour"],
        [30 * 24 * 60, 24 * 60, "d", "day"],
        [365 * 24 * 60, 30 * 24 * 60, "mo", "month"],
        [Infinity, 365 * 24 * 60, "y", "year"],
    ];
    const minutes = Math.max(1, Math.round(ms / 60_000));
    const [, size, short, name] = units.find(([limit]) => minutes < limit)!;
    const value = size >= 30 * 24 * 60 ? Math.round((minutes / size) * 10) / 10 : Math.round(minutes / size);
    return long ? `${value} ${name}${value === 1 ? "" : "s"}` : `${value}${short}`;
}

// The query that looks up an entry: its first variant without marks and the plural, such as "der Apfel" for
// "der Apfel, die Äpfel", "dégoûtant" for "dégoûtant/dégoûtante" and "le" for "le<br>la<br>les".
export function lookupQuery(entry: string): string {
    return entry
        .split(/<br\s*\/?>/i)[0]!
        .replace(/\[[^\]]*\]/g, " ")
        .split(",")[0]!
        .split(/\s+/)
        .map((word) => word.split("/")[0]!)
        .join(" ")
        .trim();
}
