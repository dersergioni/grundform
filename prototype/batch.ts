// Runs the test words on one or more models. For each model, <out>/<model>/ gets one JSON file per word
// and report.md with the rendered cards; <out>/summary.md compares the models. <out> is out/ by default.
// Each card is checked against Wiktionary as in the plugin, and the summary counts the German and French
// transcriptions that Wiktionary confirmed, the ones it corrected and the ones it could not verify.
// Usage: node prototype/batch.ts [--model a,b:low] [--words file] [--concurrency 4] [--out dir]

import fs from "node:fs/promises";
import path from "node:path";
import { requestCard, type CardResult } from "../src/ai.ts";
import type { Equivalent, WordCard } from "../src/card.ts";
import { checkCard, uncheckedEquivalents } from "../src/wiktionary.ts";
import {
    getWithFetch,
    kOutDir,
    loadEnv,
    loadLanguages,
    loadSettings,
    modelName,
    parseOptions,
    postWithFetch,
} from "./env.ts";
import { costUsd } from "./prices.ts";
import { renderCard } from "./render.ts";

interface TestWord {
    query: string;
    hint?: string;
}

// The German and French transcriptions of a card after the Wiktionary check.
interface Check {
    confirmed: number;
    corrected: number;
    unverified: number;
    // A German noun with another gender or plural, or a French noun with another gender, on Wiktionary.
    entriesCorrected: number;
}

interface Outcome {
    word: TestWord;
    result?: CardResult;
    // The card as the model gave it, before the check corrected it.
    original?: WordCard;
    // Undefined when Wiktionary did not answer.
    check?: Check;
    checkError?: string;
    error?: string;
}

// Checks the card as the plugin does, which corrects it in place, and counts what the check changed.
async function check(card: WordCard): Promise<Check> {
    const targets = [...uncheckedEquivalents(card)].filter((equivalent) => equivalent.ipa);
    const before = new Map<Equivalent, { ipa: string; entry: string; gender: string }>(
        targets.map((equivalent) => [
            equivalent,
            { ipa: equivalent.ipa, entry: equivalent.entry, gender: equivalent.gender },
        ]),
    );
    const { unchecked } = await checkCard(card, getWithFetch);
    const result: Check = { confirmed: 0, corrected: 0, unverified: 0, entriesCorrected: 0 };
    for (const [equivalent, old] of before) {
        if (unchecked.has(equivalent)) {
            ++result.unverified;
        } else if (equivalent.ipa === old.ipa) {
            ++result.confirmed;
        } else {
            ++result.corrected;
        }
        if (equivalent.entry !== old.entry || equivalent.gender !== old.gender) {
            ++result.entriesCorrected;
        }
    }
    return result;
}

// The senses that give an entry in every card language.
function completeSenses(card: WordCard, languages: readonly string[]): number {
    return card.senses.filter((sense) =>
        languages.every((code) => sense.equivalents.some((item) => item.language === code && item.entry.trim())),
    ).length;
}

// One query per line, optionally followed by a language hint such as "@de"; "#" starts a comment line.
function parseWords(text: string): TestWord[] {
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
            const [, query, hint] = line.match(/^(.*?)\s+@(\w+)$/) ?? [];
            return query && hint ? { query, hint } : { query: line };
        });
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await task(items[index]!, index);
        }
    });
    await Promise.all(workers);
    return results;
}

function fileName(index: number, query: string): string {
    const slug = query
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-|-$/g, "");
    return `${String(index + 1).padStart(2, "0")}-${slug}.json`;
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function formatUsd(value: number | undefined): string {
    return value === undefined ? "n/a" : `$${value.toFixed(4)}`;
}

loadEnv();
const { options } = parseOptions(process.argv.slice(2), ["model", "words", "concurrency", "out"]);
const models = modelName(options.get("model"))
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
const wordsFile = options.get("words") ?? path.join(import.meta.dirname, "words.txt");
const concurrency = Number(options.get("concurrency") ?? 4);
if (!Number.isInteger(concurrency) || concurrency < 1) {
    console.error("--concurrency takes a whole number from 1");
    process.exit(1);
}
const outDir = path.resolve(options.get("out") ?? kOutDir);
const languages = loadLanguages();
const words = parseWords(await fs.readFile(wordsFile, "utf8"));

const summary = [
    "| Model | OK | Failed | Senses | Complete senses | IPA confirmed | IPA corrected | IPA unverified | Entries corrected | Cards not checked | Median latency, s | Total cost |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

for (const model of models) {
    const settings = loadSettings(model);
    const dir = path.join(outDir, model.replace(/[/:]/g, "-"));
    await fs.mkdir(dir, { recursive: true });

    const outcomes = await mapLimit(words, concurrency, async (word, index): Promise<Outcome> => {
        let outcome: Outcome;
        try {
            const result = await requestCard(settings, languages, word.query, word.hint, postWithFetch);
            // The card as the model gave it, before the check corrects it.
            const original = structuredClone(result.card);
            outcome = { word, result, original };
            try {
                outcome.check = await check(result.card);
            } catch (error) {
                outcome.checkError = error instanceof Error ? error.message : String(error);
            }
        } catch (error) {
            outcome = { word, error: error instanceof Error ? error.message : String(error) };
        }
        const { result, original, check: checked, checkError, error } = outcome;
        await fs.writeFile(
            path.join(dir, fileName(index, word.query)),
            JSON.stringify(
                result
                    ? { model, ...word, ...result, card: original, checked: result.card, check: checked, checkError }
                    : { model, ...word, error },
                null,
                2,
            ) + "\n",
        );
        const status = outcome.result ? `${(outcome.result.latencyMs / 1000).toFixed(1)} s` : "failed";
        console.log(`${model} ${index + 1}/${words.length} ${word.query}: ${status}`);
        return outcome;
    });

    const report = [`# ${model}`, ""];
    const costs: number[] = [];
    outcomes.forEach(({ word, result, original, check, checkError, error }, index) => {
        report.push(`## ${index + 1}. ${word.query}${word.hint ? ` @${word.hint}` : ""}`, "");
        if (!result) {
            report.push(`Error: ${error}`, "");
            return;
        }
        const cost = costUsd(settings.model, result.usage);
        if (cost !== undefined) {
            costs.push(cost);
        }
        report.push(renderCard(original ?? result.card, languages), "");
        report.push(
            `_${(result.latencyMs / 1000).toFixed(1)} s, ${result.usage.promptTokens} prompt, ` +
                `${result.usage.completionTokens} completion (${result.usage.reasoningTokens} reasoning) tokens, ` +
                `${formatUsd(cost)}_`,
            "",
        );
        if (checkError) {
            report.push(`_Wiktionary: ${checkError}_`, "");
        } else if (check) {
            report.push(
                `_Wiktionary: ${check.confirmed} confirmed, ${check.corrected} corrected, ${check.unverified} unverified; ` +
                    `${check.entriesCorrected} entries corrected_`,
                "",
            );
        }
    });
    await fs.writeFile(path.join(dir, "report.md"), report.join("\n"));

    const done = outcomes.filter((outcome) => outcome.result);
    const total = costs.length > 0 ? costs.reduce((sum, cost) => sum + cost, 0) : undefined;
    const latency = median(done.map((outcome) => outcome.result!.latencyMs)) / 1000;
    const sum = (count: (outcome: Outcome) => number): number =>
        done.reduce((result, outcome) => result + count(outcome), 0);
    summary.push(
        `| ${model} | ${done.length} | ${outcomes.length - done.length} | ` +
            `${sum((outcome) => outcome.result!.card.senses.length)} | ` +
            `${sum((outcome) => completeSenses(outcome.result!.card, languages))} | ` +
            `${sum((outcome) => outcome.check?.confirmed ?? 0)} | ${sum((outcome) => outcome.check?.corrected ?? 0)} | ` +
            `${sum((outcome) => outcome.check?.unverified ?? 0)} | ` +
            `${sum((outcome) => outcome.check?.entriesCorrected ?? 0)} | ` +
            `${done.filter((outcome) => outcome.checkError).length} | ` +
            `${latency.toFixed(1)} | ${formatUsd(total)} |`,
    );
}

await fs.writeFile(path.join(outDir, "summary.md"), summary.join("\n") + "\n");
console.log(`\n${summary.join("\n")}`);
