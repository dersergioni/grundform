// The grundform Obsidian plugin: looks up a word and shows its card.

import { MarkdownView, normalizePath, Notice, Plugin, requestUrl, type RequestUrlParam } from "obsidian";
import type { AiSettings, PostJson } from "./ai.ts";
import { CardCache, cardCacheKey } from "./card-cache.ts";
import { type ExampleSentence, kFrenchArticleStyles } from "./card.ts";
import { DictionaryNote } from "./dictionary-note.ts";
import { ExampleCache, type RowWords } from "./examples.ts";
import { kEnglishVariants, kExplanationChoices, parseLanguages, setLearner } from "./languages.ts";
import { type CardLookup, lookUpCard } from "./lookup.ts";
import { CardModal, LookupModal } from "./modals.ts";
import { GrundformSettingTab, type GrundformSettings, kDefaultSettings } from "./settings.ts";
import { needsSetup, SetupModal } from "./setup-modal.ts";
import { StudyLog } from "./study-log.ts";
import { kStudyViewType, StudyView } from "./study-view.ts";
import { errorText } from "./ui.ts";
import type { GetText } from "./wiktionary.ts";

// Longer text is a sentence or a paragraph selected by mistake rather than a word or phrase.
const kMaxQueryLength = 80;
// A lookup waits this long for the card cache, which WebKit may leave without an answer after the app resumes.
const kCacheWaitMs = 1000;

// A copy of settings, which are plain JSON; structuredClone is missing before iOS 15.4.
function copy<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

// requestUrl uses the native networking of Obsidian, which CORS does not restrict.
async function sendRequest(request: RequestUrlParam, timeoutMs: number): Promise<{ status: number; text: string }> {
    let timer: number | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(`No response in ${timeoutMs / 1000} s`)), timeoutMs);
    });
    try {
        const response = await Promise.race([requestUrl({ ...request, throw: false }), timeout]);
        return { status: response.status, text: response.text };
    } finally {
        window.clearTimeout(timer);
    }
}

const postWithRequestUrl: PostJson = (url, headers, body, timeoutMs) =>
    sendRequest({ url, method: "POST", headers, body }, timeoutMs);

const getWithRequestUrl: GetText = (url, headers, timeoutMs) => sendRequest({ url, method: "GET", headers }, timeoutMs);

export default class GrundformPlugin extends Plugin {
    settings: GrundformSettings = { ...kDefaultSettings };
    // The settings as data.json held them when this device last read or wrote it, to tell a change made here from
    // one that another device synced in meanwhile.
    private stored: GrundformSettings = { ...kDefaultSettings };
    // The last read or write of data.json. They go one at a time: a read that overlapped a write of this device would
    // take the settings it wrote for the changes of another device and undo what was typed since.
    private settingsTurn: Promise<unknown> = Promise.resolve();
    // A save waiting for its turn. The saves asked meanwhile join it, since it writes the settings as they are then.
    private waitingSave: Promise<void> | undefined;
    private readonly settingTab = new GrundformSettingTab(this.app, this);
    readonly dictionary = new DictionaryNote(this);
    // One cache per vault on this device.
    readonly cache = new CardCache(`grundform-cache-${this.app.vault.getName()}`);
    // The example sentences of the study tab, on this device.
    readonly examples = new ExampleCache();
    // The answers of the study tab, in the plugin folder, which the vault syncs to the other devices.
    readonly studyLog = new StudyLog(
        this.app.vault.adapter,
        normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/study`),
    );

    async onload(): Promise<void> {
        await this.loadSettings();
        this.register(() => this.cache.close());
        this.addSettingTab(this.settingTab);

        this.registerView(kStudyViewType, (leaf) => new StudyView(leaf, this));

        this.addRibbonIcon("languages", "Look up a word in grundform", () => this.openLookup());
        this.addRibbonIcon("graduation-cap", "Study the grundform dictionary", () => void this.openStudy());
        this.addCommand({
            id: "look-up-word",
            name: "Look up a word",
            icon: "languages",
            callback: () => this.openLookup(),
        });
        this.addCommand({
            id: "study",
            name: "Study the dictionary",
            icon: "graduation-cap",
            callback: () => void this.openStudy(),
        });
        this.addCommand({
            id: "look-up-selection",
            name: "Look up the selection",
            icon: "languages",
            callback: () => {
                const selection = this.selectedText();
                if (selection) {
                    this.lookUp(selection);
                } else {
                    new Notice("Select a word first.");
                }
            },
        });

        this.registerEvent(
            this.app.workspace.on("editor-menu", (menu, editor) => {
                // The selection, or else the word at the cursor.
                let query = editor.getSelection().trim();
                if (!query) {
                    const word = editor.wordAt(editor.getCursor());
                    query = word ? editor.getRange(word.from, word.to).trim() : "";
                }
                if (!query) {
                    return;
                }
                const label = query.length > 30 ? `${query.slice(0, 30)}…` : query;
                menu.addItem((item) =>
                    item
                        .setTitle(`Look up "${label}" in grundform`)
                        .setIcon("languages")
                        .onClick(() => this.lookUp(query)),
                );
            }),
        );

        this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.dictionary.followRename(file, oldPath)));

        // Another device may have changed the settings while this one was in the background.
        this.registerDomEvent(activeDocument, "visibilitychange", () => {
            if (activeDocument.visibilityState === "visible") {
                this.inTurn(() => this.takeStoredSettings()).then(
                    (changed) => {
                        if (changed) {
                            this.refreshStudyViews();
                            // An open settings tab would otherwise write back the lists it was drawn with.
                            this.settingTab.redrawIfShown();
                        }
                    },
                    (error: unknown) => {
                        console.warn("grundform: the settings were not read again", error);
                    },
                );
            }
        });

        // obsidian://grundform?word=ablegen&lang=de opens the card, for example from a Shortcut in the iOS Share sheet.
        this.registerObsidianProtocolHandler("grundform", (params) => {
            const word = params.word?.trim();
            if (word) {
                this.lookUp(word, params.lang);
            } else {
                new Notice("The grundform link has no word parameter.");
            }
        });
    }

    // The settings in data.json as loadData gives it, the defaults for a new install. Only the settings this version
    // knows: a key of a removed setting drops out of data.json on the next save. A data.json from before a setting
    // keeps the behaviour it had: the full French article and English explanations.
    private parseSettings(data: unknown): GrundformSettings {
        const saved = (data ?? {}) as Record<string, unknown>;
        const known = Object.fromEntries(Object.entries(saved).filter(([key]) => key in kDefaultSettings));
        // A data.json from before a setting keeps the behaviour it had.
        const older = (key: keyof GrundformSettings): boolean => Object.keys(saved).length > 0 && !(key in saved);
        const choice = <T extends string>(value: unknown, values: readonly T[], fallback: T): T =>
            values.includes(value as T) ? (value as T) : fallback;
        return {
            ...kDefaultSettings,
            ...known,
            languages: parseLanguages(saved.languages),
            frenchArticles: choice(
                saved.frenchArticles,
                kFrenchArticleStyles,
                older("frenchArticles") ? "full" : kDefaultSettings.frenchArticles,
            ),
            english: choice(saved.english, kEnglishVariants, kDefaultSettings.english),
            explanations: choice(
                saved.explanations,
                kExplanationChoices,
                older("explanations") ? "english" : kDefaultSettings.explanations,
            ),
        };
    }

    private async loadSettings(): Promise<void> {
        this.stored = this.parseSettings(await this.loadData());
        this.settings = copy(this.stored);
        this.applyLearner();
    }

    // Takes each setting that changed in data.json since this device last read or wrote it, unless it changed here as
    // well; returns whether any did. A device that kept old settings in memory would otherwise write them back.
    private async takeStoredSettings(): Promise<boolean> {
        const data: unknown = await this.loadData();
        // No data.json, or one that cannot be read, as while iCloud keeps only a placeholder of it, says nothing about
        // the settings: taken for the defaults, it would reset them here and, with the next save, on every device.
        if (data === null || data === undefined) {
            return false;
        }
        const disk = this.parseSettings(data);
        const settings = this.settings as unknown as Record<string, unknown>;
        const stored = this.stored as unknown as Record<string, unknown>;
        let changed = false;
        for (const [key, value] of Object.entries(disk)) {
            const there = JSON.stringify(value);
            if (
                there !== JSON.stringify(stored[key]) &&
                JSON.stringify(settings[key]) === JSON.stringify(stored[key])
            ) {
                settings[key] = copy(value);
                changed = true;
            }
        }
        this.stored = disk;
        this.applyLearner();
        return changed;
    }

    // No onExternalSettingsChange: Obsidian calls it for every change of data.json on disk that it takes for an
    // external one and then redraws the open settings tab, which takes the focus away from a field being edited.
    // The changes of other devices are taken here and when Obsidian comes back to the foreground instead.
    saveSettings(): Promise<void> {
        this.waitingSave ??= this.inTurn(async () => {
            this.waitingSave = undefined;
            // A data.json that cannot be read is written over with the settings of this device.
            await this.takeStoredSettings().catch(() => false);
            // The settings as written: a field may change them again before the write is done.
            const written = copy(this.settings);
            await this.saveData(written);
            this.stored = written;
            this.applyLearner();
            this.refreshStudyViews();
        });
        return this.waitingSave;
    }

    // Runs a read or write of data.json after the ones before it.
    private inTurn<T>(task: () => Promise<T>): Promise<T> {
        const result = this.settingsTurn.then(task);
        this.settingsTurn = result.catch(() => undefined);
        return result;
    }

    // The learner's own language: the one studied from, or else the first card language.
    nativeLanguage(): string {
        return this.settings.studyFrom || this.settings.languages[0] || "";
    }

    // Hands the settings that change how the cards write their languages to every module.
    private applyLearner(): void {
        const { english, explanations } = this.settings;
        setLearner({ english, native: this.nativeLanguage(), explanations });
    }

    private refreshStudyViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(kStudyViewType)) {
            if (leaf.view instanceof StudyView) {
                leaf.view.refresh();
            }
        }
    }

    // The selected text of the active note: the editor selection in editing mode, the page selection in reading mode.
    private selectedText(): string {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (view?.getMode() === "source") {
            return view.editor.getSelection().trim();
        }
        return activeWindow.getSelection()?.toString().trim() ?? "";
    }

    private openLookup(): void {
        new LookupModal(this.app, (query) => this.lookUp(query)).open();
    }

    // Shows the study tab, opening it in a new tab the first time, and reads the answers of other devices again.
    private async openStudy(): Promise<void> {
        const workspace = this.app.workspace;
        let leaf = workspace.getLeavesOfType(kStudyViewType)[0];
        if (!leaf) {
            leaf = workspace.getLeaf("tab");
            await leaf.setViewState({ type: kStudyViewType, active: true });
        } else if (leaf.view instanceof StudyView) {
            leaf.view.reloadIfStale();
        }
        await workspace.revealLeaf(leaf);
    }

    // The card from the cache, or else a new lookup, which the cache keeps unless the model found no such word or the
    // Wiktionary check failed. A cache that cannot be read or written only makes the lookup slower. With fresh set,
    // the cache is skipped and its card replaced, or removed when the new card is not kept.
    private async lookUpCached(
        ai: AiSettings,
        languages: readonly string[],
        query: string,
        languageHint: string | undefined,
        fresh: boolean,
    ): Promise<CardLookup> {
        const key = cardCacheKey(ai, languages, query, languageHint);
        const cached = fresh
            ? undefined
            : await Promise.race([this.cache.get(key), sleep(kCacheWaitMs).then(() => undefined)]).catch(
                  () => undefined,
              );
        if (cached) {
            return cached;
        }
        const lookup = await lookUpCard(ai, languages, query, languageHint, postWithRequestUrl, getWithRequestUrl);
        // A card for a word the model did not find, or one Wiktionary could not check, is asked for again next time.
        if (lookup.card.found && lookup.wiktionary !== "unavailable") {
            this.cache.put(key, lookup).catch((error: unknown) => {
                console.warn("grundform: the card was not cached", error);
            });
        } else if (fresh) {
            this.cache.delete(key).catch((error: unknown) => {
                console.warn("grundform: the cached card was not removed", error);
            });
        }
        return lookup;
    }

    // Asks for the learner's own language, the languages to learn and the API key, saves them and goes on with next.
    private setUp(next: () => void): void {
        new SetupModal(this.app, this.settings, ({ native, learned, apiKey }) => {
            this.settings.studyFrom = native;
            this.settings.languages = [native, ...learned];
            this.settings.apiKey = apiKey;
            this.saveSettings().then(next, (error: unknown) => {
                new Notice(`grundform: ${errorText(error)}`);
            });
        }).open();
    }

    // The example sentences of a dictionary row, kept on this device or else written by the model.
    rowExamples(words: RowWords): Promise<ExampleSentence[]> {
        const { baseUrl, apiKey, model, reasoningEffort } = this.settings;
        const stored = this.examples.stored(words);
        if (stored) {
            return Promise.resolve(stored);
        }
        if (!apiKey) {
            return Promise.reject(new Error("Put the API key into the grundform settings."));
        }
        const ai: AiSettings = { baseUrl, apiKey, model, reasoningEffort };
        return this.examples.get(ai, words, postWithRequestUrl);
    }

    lookUp(query: string, languageHint?: string, fresh = false): void {
        const { baseUrl, apiKey, model, reasoningEffort, languages, frenchArticles } = this.settings;
        if (query.length > kMaxQueryLength) {
            new Notice(`grundform looks up a word or a short phrase of up to ${kMaxQueryLength} characters.`);
            return;
        }
        if (needsSetup(this.settings)) {
            this.setUp(() => this.lookUp(query, languageHint, fresh));
            return;
        }
        const ai: AiSettings = { baseUrl, apiKey, model, reasoningEffort };
        const result = this.lookUpCached(ai, languages, query, languageHint, fresh);
        // Every language but the learner's own gets a button that speaks its words.
        const native = this.nativeLanguage();
        new CardModal(this.app, {
            query,
            languages,
            spoken: new Set(languages.filter((language) => language !== native)),
            frenchArticles,
            model,
            result,
            dictionary: this.dictionary,
            lookUpAgain: () => this.lookUp(query, languageHint, true),
            lookUpAs: (language) => this.lookUp(query, language),
            reopen: () => this.lookUp(query, languageHint),
        }).open();
    }
}
