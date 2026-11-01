// Pronunciation through the speech synthesis of the system: the voices of macOS and iOS, which need no network and
// cost nothing.

import { elidedArticle } from "./card.ts";
import { findLanguage } from "./languages.ts";

// The text of a dictionary entry as it is spoken: its forms and variants one after another, without the hints in
// brackets and parentheses. The full article that a French entry may keep to show the gender is elided, as in
// "le/la élève", spoken "l'élève".
export function spokenText(entry: string, language: string, transcription = ""): string {
    const article = language === "fr" ? elidedArticle(entry, transcription) : undefined;
    return (article ? `l'${entry.slice(article.length)}` : entry)
        .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
        .replace(/<br\s*\/?>|\/|\.\.\.|…/gi, ", ")
        .replace(/\s+/g, " ")
        .replace(/\s+,/g, ",")
        .replace(/(,\s*)+/g, ", ")
        .replace(/^[\s,]+|[\s,]+$/g, "");
}

function speechSynthesis(): SpeechSynthesis | undefined {
    return typeof window.speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined"
        ? undefined
        : window.speechSynthesis;
}

// Whether the system has speech synthesis and the language a voice tag. The first call also makes Chromium load its
// list of voices.
export function canSpeak(language: string): boolean {
    const synthesis = speechSynthesis();
    synthesis?.getVoices();
    return synthesis !== undefined && findLanguage(language)?.voice !== undefined;
}

// The Eloquence voices of Apple, which sound robotic. macOS adds the region to the name of a voice that serves several,
// as in "Eddy (English (United Kingdom))", but not to "Jacques", which serves French alone.
const kEloquenceVoices = new Set(["Eddy", "Flo", "Grandma", "Grandpa", "Jacques", "Reed", "Rocko", "Sandy", "Shelley"]);

// The best voice of the system for a language tag such as "en-GB": a voice of the region over one of the language
// alone, and a premium or enhanced voice over a plain one. The Eloquence voices come after the other voices of their
// region. Without a voice of the language, the system picks one by the language of the utterance.
function pickVoice(voices: readonly SpeechSynthesisVoice[], tag: string): SpeechSynthesisVoice | undefined {
    const wanted = tag.toLowerCase();
    const base = wanted.split("-")[0]!;
    let best: SpeechSynthesisVoice | undefined;
    let bestScore = 0;
    for (const voice of voices) {
        const lang = voice.lang.toLowerCase().replace("_", "-");
        if (lang.split("-")[0] !== base) {
            continue;
        }
        let score = lang === wanted ? 10 : 5;
        if (/premium/i.test(voice.name)) {
            score += 3;
        } else if (/enhanced/i.test(voice.name)) {
            score += 2;
        }
        if (kEloquenceVoices.has(voice.name.replace(/\s*\(.*$/, ""))) {
            score -= 4;
        }
        if (voice.localService) {
            score += 1;
        }
        if (score > bestScore) {
            best = voice;
            bestScore = score;
        }
    }
    return best;
}

// Speaks the text in the language, stopping what is being spoken.
export function speak(text: string, language: string): void {
    const synthesis = speechSynthesis();
    const tag = findLanguage(language)?.voice;
    if (!synthesis || !tag || !text) {
        return;
    }
    // Safari may drop an utterance that comes right after a cancel, so only speech under way is cancelled.
    if (synthesis.speaking || synthesis.pending) {
        synthesis.cancel();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = tag;
    const voice = pickVoice(synthesis.getVoices(), tag);
    if (voice) {
        utterance.voice = voice;
    }
    synthesis.speak(utterance);
}
