// Requests a word card, or other structured answers, from an OpenAI-compatible chat completions API.

import { buildCardSchema, type Schema, type WordCard } from "./card.ts";
import { buildSystemPrompt, buildUserMessage } from "./prompt.ts";

export interface AiSettings {
    baseUrl: string;
    apiKey: string;
    model: string;
    // The reasoning_effort value, such as "none" or "low"; empty or undefined leaves the parameter out.
    reasoningEffort?: string;
}

export interface Usage {
    promptTokens: number;
    cachedPromptTokens: number;
    // OpenAI includes reasoning tokens in completion tokens; xAI counts them apart and bills both.
    completionTokens: number;
    reasoningTokens: number;
    // Exact cost from xAI's usage.cost_in_usd_ticks, undefined for other providers.
    costUsd: number | undefined;
}

export interface CardResult {
    card: WordCard;
    usage: Usage;
    rawUsage: unknown;
    latencyMs: number;
}

// Sends a JSON POST request and returns the status and the body; fails after timeoutMs.
export type PostJson = (
    url: string,
    headers: Record<string, string>,
    body: string,
    timeoutMs: number,
) => Promise<{ status: number; text: string }>;

// The parts of a chat completions response that the plugin reads; a provider may leave any of them out.
interface ChatResponse {
    choices?: { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }[];
    usage?: {
        prompt_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
        cost_in_usd_ticks?: unknown;
    };
}

const kTimeoutMs = 120_000;
const kTicksPerUsd = 10_000_000_000;

// The message of an API error body such as {"error": {"message": "..."}}, or else the start of the body.
function errorMessage(text: string): string {
    try {
        const message = (JSON.parse(text) as { error?: { message?: unknown } } | null)?.error?.message;
        if (typeof message === "string") {
            return message;
        }
    } catch {
        // The body is not JSON.
    }
    return text.slice(0, 300);
}

// Where a JSON answer departs from its schema, such as "senses[0].equivalents[1].ipa is missing", or undefined when it
// follows it. The check covers what the schemas here use: objects whose properties are all required, as strict schemas
// want, arrays, strings with or without a list of values, and booleans. Properties the schema does not name do no
// harm and pass.
function schemaMismatch(value: unknown, schema: Schema, path = ""): string | undefined {
    const where = path || "it";
    if (schema.type === "object") {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            return `${where} is not an object`;
        }
        for (const [key, property] of Object.entries(schema.properties as Record<string, Schema>)) {
            const at = path ? `${path}.${key}` : key;
            if (!(key in value)) {
                return `${at} is missing`;
            }
            const mismatch = schemaMismatch((value as Record<string, unknown>)[key], property, at);
            if (mismatch) {
                return mismatch;
            }
        }
    } else if (schema.type === "array") {
        if (!Array.isArray(value)) {
            return `${where} is not a list`;
        }
        for (const [index, item] of value.entries()) {
            const mismatch = schemaMismatch(item, schema.items as Schema, `${path}[${index}]`);
            if (mismatch) {
                return mismatch;
            }
        }
    } else if (schema.type === "string") {
        if (typeof value !== "string") {
            return `${where} is not a string`;
        }
        if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
            return `${where} has an unknown value "${value}"`;
        }
    } else if (schema.type === "boolean" && typeof value !== "boolean") {
        return `${where} is not true or false`;
    }
    return undefined;
}

function parseJson(text: string, what: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        throw new Error(`${what} is not valid JSON: ${text.slice(0, 200)}`);
    }
}

// A chat completions request whose answer follows the JSON schema.
export function buildChatRequest(
    settings: Pick<AiSettings, "model" | "reasoningEffort">,
    system: string,
    user: string,
    name: string,
    schema: Schema,
) {
    return {
        model: settings.model,
        ...(settings.reasoningEffort ? { reasoning_effort: settings.reasoningEffort } : {}),
        messages: [
            { role: "system", content: system },
            { role: "user", content: user },
        ],
        response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
    };
}

export function buildCardRequest(
    settings: Pick<AiSettings, "model" | "reasoningEffort">,
    languages: readonly string[],
    query: string,
    languageHint?: string,
) {
    return buildChatRequest(
        settings,
        buildSystemPrompt(languages),
        buildUserMessage(query, languageHint),
        "word_card",
        buildCardSchema(languages),
    );
}

// Sends a request that buildChatRequest made and returns its answer as parsed JSON that follows the schema of the
// request; what names the answer in errors.
export async function requestJson(
    settings: AiSettings,
    body: ReturnType<typeof buildChatRequest>,
    post: PostJson,
    what: string,
    timeoutMs = kTimeoutMs,
): Promise<{ value: unknown; usage: Usage; rawUsage: unknown; latencyMs: number }> {
    const started = performance.now();
    const { status, text } = await post(
        `${settings.baseUrl}/chat/completions`,
        { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
        JSON.stringify(body),
        timeoutMs,
    );
    const latencyMs = Math.round(performance.now() - started);
    if (status < 200 || status >= 300) {
        throw new Error(`HTTP ${status}: ${errorMessage(text)}`);
    }

    const data = (parseJson(text, "The API response") ?? {}) as ChatResponse;
    const choice = data.choices?.[0];
    if (typeof choice?.message?.refusal === "string" && choice.message.refusal) {
        throw new Error(`The model refused: ${choice.message.refusal}`);
    }
    if (choice?.finish_reason === "length") {
        throw new Error("The answer was cut off at the token limit.");
    }
    const content = choice?.message?.content;
    if (typeof content !== "string") {
        throw new Error(`No message content in the response: ${text.slice(0, 300)}`);
    }
    const value = parseJson(content, what);
    const mismatch = schemaMismatch(value, body.response_format.json_schema.schema);
    if (mismatch) {
        throw new Error(
            `${what} does not follow the schema: ${mismatch}. The provider may not support strict JSON schemas.`,
        );
    }

    return {
        value,
        usage: {
            promptTokens: data.usage?.prompt_tokens ?? 0,
            cachedPromptTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
            completionTokens: data.usage?.completion_tokens ?? 0,
            reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
            costUsd:
                typeof data.usage?.cost_in_usd_ticks === "number"
                    ? data.usage.cost_in_usd_ticks / kTicksPerUsd
                    : undefined,
        },
        rawUsage: data.usage ?? null,
        latencyMs,
    };
}

export async function requestCard(
    settings: AiSettings,
    languages: readonly string[],
    query: string,
    languageHint: string | undefined,
    post: PostJson,
): Promise<CardResult> {
    const body = buildCardRequest(settings, languages, query, languageHint);
    const { value, ...result } = await requestJson(settings, body, post, "The card");
    return { card: value as WordCard, ...result };
}
