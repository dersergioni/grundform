// The first setup: the learner's own language, the languages to learn and the API key, asked by the first lookup.

import { type App, getLanguage, Modal, requireApiVersion, Setting } from "obsidian";
import { kDefaultLanguages, kLanguages, kMinLanguages, languageName } from "./languages.ts";
import type { GrundformSettings } from "./settings.ts";
import { onEnter, plainInput } from "./ui.ts";

// The settings that the setup asks for.
type SetupSettings = Readonly<Pick<GrundformSettings, "apiKey" | "languages" | "studyFrom">>;

export interface Setup {
    // The learner's own language, which becomes the setting Your language and the first card language.
    native: string;
    // The languages to learn, in the order of the card columns.
    learned: string[];
    apiKey: string;
}

function isKnown(code: string): boolean {
    return kLanguages.some((language) => language.code === code);
}

// The language of the Obsidian interface when the cards know it, or else English, as on an Obsidian before 1.8.7,
// which has no getLanguage.
function interfaceLanguage(): string {
    const code = requireApiVersion("1.8.7") ? getLanguage().split("-")[0]!.toLowerCase() : "en";
    return isKnown(code) ? code : "en";
}

// Whether the card languages are still the defaults, which say nothing about the learner.
function defaultLanguages(languages: readonly string[]): boolean {
    return languages.join() === kDefaultLanguages.join();
}

// The learner's own language as far as the settings tell it: the setting Your language, the first card language once
// the card languages are no longer the defaults, or else the language of the Obsidian interface.
function guessNative({ languages, studyFrom }: SetupSettings): string {
    if (studyFrom) {
        return studyFrom;
    }
    return !defaultLanguages(languages) && languages[0] ? languages[0] : interfaceLanguage();
}

// Whether a lookup asks for the setup first: without an API key, or while the settings do not tell the learner's own
// language, as when the key was entered in the settings first. The first default language would pass for it.
export function needsSetup({ apiKey, languages, studyFrom }: SetupSettings): boolean {
    return !apiKey || (!studyFrom && defaultLanguages(languages));
}

export class SetupModal extends Modal {
    private readonly settings: SetupSettings;
    private readonly onStart: (setup: Setup) => void;

    constructor(app: App, settings: SetupSettings, onStart: (setup: Setup) => void) {
        super(app);
        this.settings = settings;
        this.onStart = onStart;
    }

    onOpen(): void {
        this.titleEl.setText("Set up grundform");
        this.contentEl.createEl("p", {
            cls: "gf-muted",
            text: "A card shows each sense of a word in your language and in the languages you learn. Settings → grundform changes all of this later and has more settings.",
        });

        const current = this.settings.languages;
        let native = guessNative(this.settings);
        const learned = new Set(current.filter((code) => code !== native));
        // A key entered in the settings is kept, and the setup asks only for the languages.
        let apiKey = this.settings.apiKey;

        new Setting(this.contentEl)
            .setName("Your language")
            .setDesc("The cards explain in it, and the study tab asks from it.")
            .addDropdown((dropdown) => {
                for (const language of kLanguages) {
                    dropdown.addOption(language.code, language.name);
                }
                dropdown.setValue(native).onChange((value) => {
                    native = value;
                    learned.delete(native);
                    showLanguages();
                    update();
                });
            });

        const learnedSetting = new Setting(this.contentEl)
            .setName("Languages you learn")
            .setDesc("One or more. The card shows them after your language.");
        // Under the description: on the phone Obsidian stretches the fields of the control part to its width.
        const list = learnedSetting.infoEl.createDiv({ cls: "gf-setup-languages" });
        const showLanguages = (): void => {
            list.empty();
            for (const language of kLanguages) {
                if (language.code === native) {
                    continue;
                }
                const label = list.createEl("label");
                const checkbox = label.createEl("input", { type: "checkbox" });
                checkbox.checked = learned.has(language.code);
                checkbox.addEventListener("change", () => {
                    if (checkbox.checked) {
                        learned.add(language.code);
                    } else {
                        learned.delete(language.code);
                    }
                    update();
                });
                label.appendText(language.name);
            }
        };

        if (!apiKey) {
            new Setting(this.contentEl)
                .setName("API key")
                .setDesc(
                    "The key of OpenAI; Settings → grundform takes another provider and model. Stored in data.json in the plugin folder of the vault.",
                )
                .addText((text) => {
                    text.inputEl.type = "password";
                    plainInput(text.inputEl);
                    text.onChange((value) => {
                        apiKey = value.trim();
                        update();
                    });
                    // submit is declared below, after this callback has run.
                    onEnter(text.inputEl, () => submit());
                });
        }

        // Languages already on the card keep their order; the others follow in the order of the list.
        const columns = (): string[] => [
            ...current.filter((code) => learned.has(code)),
            ...kLanguages
                .map((language) => language.code)
                .filter((code) => learned.has(code) && !current.includes(code)),
        ];
        const ready = (): boolean => apiKey !== "" && learned.size >= kMinLanguages - 1;
        const submit = (): void => {
            if (ready()) {
                this.close();
                this.onStart({ native, learned: columns(), apiKey });
            }
        };
        const start = new Setting(this.contentEl);
        start.addButton((button) => button.setButtonText("Start").setCta().onClick(submit));
        const update = (): void => {
            start.setDesc(
                learned.size < kMinLanguages - 1
                    ? "Choose a language to learn."
                    : apiKey
                      ? `Card languages: ${[native, ...columns()].map(languageName).join(", ")}.`
                      : "Enter the API key.",
            );
            start.setDisabled(!ready());
        };

        showLanguages();
        update();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
