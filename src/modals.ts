// The input field for a query and the modal that shows its card.

import { type App, Modal, Notice } from "obsidian";
import type { FrenchArticles, WordCard } from "./card.ts";
import { type CardViewOptions, renderCardView } from "./card-view.ts";
import {
    type Dictionary,
    dictionaryLanguages,
    type DictionaryRow,
    findRows,
    findSenseRows,
    senseRow,
} from "./dictionary.ts";
import { chooseDictionaryNote, createDictionaryNote, SaveModal } from "./dictionary-modals.ts";
import type { DictionaryNote } from "./dictionary-note.ts";
import { languageName } from "./languages.ts";
import type { CardLookup } from "./lookup.ts";
import { errorText, onEnter, plainInput } from "./ui.ts";

// Holding the Save button this long opens the row to correct it before saving.
const kHoldMs = 500;

// A link that runs the action instead of following an address.
function addLink(parent: HTMLElement, text: string, action: () => void): void {
    const link = parent.createEl("a", { text, href: "#" });
    link.addEventListener("click", (event) => {
        event.preventDefault();
        action();
    });
}

// The numbers of rows as the table writes them, such as "532, 1624".
function rowNumbers(rows: DictionaryRow[]): string {
    return rows.map((row) => row.cells[0]).join(", ");
}

export class LookupModal extends Modal {
    private readonly onSubmit: (query: string) => void;

    constructor(app: App, onSubmit: (query: string) => void) {
        super(app);
        this.onSubmit = onSubmit;
    }

    onOpen(): void {
        this.titleEl.setText("Look up a word");
        const input = this.contentEl.createEl("input", {
            type: "text",
            cls: "gf-input",
            attr: { placeholder: "A word or phrase in any of the card languages", enterkeyhint: "search" },
        });
        plainInput(input);
        onEnter(input, () => {
            const query = input.value.trim();
            if (query) {
                this.close();
                this.onSubmit(query);
            }
        });
        input.focus();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

// What the card modal looks up and shows, and what its links do.
interface CardModalOptions {
    query: string;
    languages: string[];
    // The languages whose entries get a button that speaks them.
    spoken: ReadonlySet<string>;
    // How the card and the saved rows write French nouns.
    frenchArticles: FrenchArticles;
    model: string;
    result: Promise<CardLookup>;
    dictionary: DictionaryNote;
    // Looks the query up again without the cache.
    lookUpAgain: () => void;
    // Looks the query up as a word of the language given.
    lookUpAs: (language: string) => void;
    // Looks the query up as before, from the cache when the card languages are the same.
    reopen: () => void;
}

export class CardModal extends Modal {
    private readonly options: CardModalOptions;
    private closed = false;
    // Stops the card from following its width, once the modal closes.
    private disconnectCard: (() => void) | undefined;

    constructor(app: App, options: CardModalOptions) {
        super(app);
        this.options = options;
    }

    onOpen(): void {
        this.modalEl.addClass("gf-card-modal");
        this.titleEl.setText(this.options.query);
        void this.showCard();
    }

    // Waits for the card and renders it; a failed request or rendering replaces the card with the error.
    private async showCard(): Promise<void> {
        // A new card takes a while, so the seconds since the lookup began show that it goes on.
        const status = this.contentEl.createEl("p", { cls: "gf-status", text: "Looking up…" });
        const started = Date.now();
        const timer = window.setInterval(() => {
            status.setText(`Looking up… ${Math.round((Date.now() - started) / 1000)} s`);
        }, 1000);
        try {
            const result = await this.options.result.finally(() => window.clearInterval(timer));
            // A dictionary note that cannot be used leaves the card without marks and save buttons, with the reason
            // under the head.
            let view: CardViewOptions = {};
            if (result.card.found) {
                try {
                    const dictionary = await this.options.dictionary.read();
                    view = dictionary ? this.dictionaryOptions(dictionary, result) : this.noteChoice();
                } catch (error) {
                    view = { headNote: (element) => element.setText(errorText(error)) };
                }
                // A language picked in the head replaces the card with the card of the query in that language.
                view.onLanguage = (language) => {
                    this.close();
                    this.options.lookUpAs(language);
                };
            }
            if (this.closed) {
                return;
            }
            view.spoken = this.options.spoken;
            view.frenchArticles = this.options.frenchArticles;
            this.contentEl.empty();
            this.titleEl.empty();
            this.disconnectCard = renderCardView(
                this.contentEl,
                result.card,
                this.options.languages,
                this.options.query,
                result.unchecked,
                view,
            );
            const parts = [
                "grundform",
                this.options.model,
                result.cached ? "from cache" : `${(result.latencyMs / 1000).toFixed(1)} s`,
                ...(result.wiktionary === "checked" ? ["checked against Wiktionary"] : []),
                ...(result.wiktionary === "unavailable" ? ["Wiktionary unavailable"] : []),
            ];
            const status = this.contentEl.createEl("p", { cls: "gf-status", text: parts.join(" · ") });
            if (result.cached) {
                status.appendText(" · ");
                addLink(status, "Look up again", () => {
                    this.close();
                    this.options.lookUpAgain();
                });
            }
        } catch (error) {
            if (this.closed) {
                return;
            }
            this.contentEl.empty();
            this.titleEl.setText(this.options.query);
            this.contentEl.createEl("p", { cls: "gf-status mod-warning", text: `Lookup failed: ${errorText(error)}` });
        }
    }

    // Without a dictionary note, the head offers to choose or create one; the card then opens again with its save
    // buttons.
    private noteChoice(): CardViewOptions {
        const done = (): void => {
            this.close();
            this.options.reopen();
        };
        return {
            headNote: (element) => {
                element.appendText("Save senses to a dictionary note to study them: ");
                addLink(element, "Choose…", () => chooseDictionaryNote(this.app, this.options.dictionary, done));
                element.appendText(" · ");
                addLink(element, "Create…", () => createDictionaryNote(this.app, this.options.dictionary, done));
            },
        };
    }

    // The rows of the dictionary that already hold the word or a sense, and a save button for the other senses. After
    // a save the note is read again, so that the head and the marks of every sense follow the rows it holds now.
    private dictionaryOptions(initial: Dictionary, result: CardLookup): CardViewOptions {
        const card: WordCard = result.card;
        const queryEntry =
            card.senses[0]?.equivalents.find((equivalent) => equivalent.language === card.query_language)?.entry ??
            card.lemma;
        let dictionary = initial;
        let headNote: HTMLElement | undefined;
        const footers = new Map<number, HTMLElement>();
        // The rows this card saved, by sense: a row corrected before saving need not match its sense.
        const savedRows = new Map<number, number>();
        const showWordRows = (): void => {
            if (!dictionaryLanguages(dictionary).includes(card.query_language)) {
                headNote?.setText(`No ${languageName(card.query_language)} column in the dictionary`);
                return;
            }
            const rows = findRows(dictionary, card.query_language, queryEntry);
            headNote?.setText(rows.length > 0 ? `In the dictionary: ${rowNumbers(rows)}` : "Not in the dictionary yet");
        };
        // The note as it is now, or else as the card last read it.
        const current = async (): Promise<Dictionary> => {
            dictionary = (await this.options.dictionary.read().catch(() => undefined)) ?? dictionary;
            return dictionary;
        };
        const fillFooter = (senseIndex: number, element: HTMLElement): void => {
            element.empty();
            const savedRow = savedRows.get(senseIndex);
            if (savedRow !== undefined) {
                element.createSpan({ cls: "gf-saved", text: `Row ${savedRow}` });
                return;
            }
            const sense = card.senses[senseIndex]!;
            const entries = new Map(
                sense.equivalents.map((equivalent) => [
                    equivalent.language,
                    [equivalent.entry, ...equivalent.alternatives],
                ]),
            );
            const { same, similar } = findSenseRows(dictionary, entries);
            if (same.length > 0) {
                element.createSpan({ cls: "gf-saved", text: `Row ${rowNumbers(same)}` });
                return;
            }
            const button = element.createEl("button", { cls: "gf-save", text: "Save" });
            button.title = "Save the row. Hold, or right-click, to correct it first.";
            if (similar.length > 0) {
                const label = similar.length === 1 ? "row" : "rows";
                element.createSpan({ cls: "gf-saved", text: `Similar: ${label}\u00a0${rowNumbers(similar)}` });
            }
            // A click saves the row at once; holding the button or a right click shows the row to correct first. Both
            // build the row from the note as it is now, so that a column renamed since the card opened gets its cell.
            const save = async (): Promise<void> => {
                button.disabled = true;
                try {
                    const { values, notes } = senseRow(
                        await current(),
                        sense,
                        this.options.languages,
                        result.unchecked,
                        this.options.frenchArticles,
                    );
                    const number = await this.options.dictionary.append(values);
                    new Notice([`Saved as row ${number}.`, ...notes].join(" "));
                    saved(senseIndex, number);
                } catch (error) {
                    button.disabled = false;
                    new Notice(`Saving failed: ${errorText(error)}`);
                }
            };
            const edit = async (): Promise<void> => {
                const note = await current();
                const { values, notes } = senseRow(
                    note,
                    sense,
                    this.options.languages,
                    result.unchecked,
                    this.options.frenchArticles,
                );
                new SaveModal(this.app, note.columns, values, notes, this.options.dictionary, (number) =>
                    saved(senseIndex, number),
                ).open();
            };
            let hold: number | undefined;
            let held = false;
            const release = (): void => {
                window.clearTimeout(hold);
                hold = undefined;
            };
            button.addEventListener("pointerdown", (event) => {
                if (event.button !== 0) {
                    return;
                }
                held = false;
                release();
                hold = window.setTimeout(() => {
                    held = true;
                    void edit();
                }, kHoldMs);
            });
            for (const name of ["pointerup", "pointercancel", "pointerleave"] as const) {
                button.addEventListener(name, release);
            }
            button.addEventListener("click", () => {
                if (held) {
                    held = false;
                    return;
                }
                void save();
            });
            button.addEventListener("contextmenu", (event) => {
                event.preventDefault();
                release();
                void edit();
            });
        };
        const saved = (senseIndex: number, number: number): void => {
            savedRows.set(senseIndex, number);
            void current().then(() => {
                showWordRows();
                for (const [index, element] of footers) {
                    fillFooter(index, element);
                }
            });
        };
        return {
            headNote: (element) => {
                headNote = element;
                showWordRows();
            },
            senseFooter: (senseIndex, element) => {
                footers.set(senseIndex, element);
                fillFooter(senseIndex, element);
            },
        };
    }

    onClose(): void {
        this.closed = true;
        this.disconnectCard?.();
        this.contentEl.empty();
    }
}
