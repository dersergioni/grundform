// Helpers shared by the card, the study tab, the dialogs and the settings tab.

import { findLanguage, type Shape } from "./languages.ts";

// The message of a caught error for a notice or a line of text.
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// Enter in a field of a dialog, outside the composition of an input method. The action may close the dialog, which
// gives the focus back to where it was, so the rest of the key press is kept from landing there.
export function onEnter(input: HTMLInputElement, action: () => void): void {
    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            action();
        }
    });
}

// Autocorrect, autocapitalization and the spell check on the iPhone would change foreign words and paths.
export function plainInput(input: HTMLInputElement): void {
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    input.spellcheck = false;
}

export function add<K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement,
    tag: K,
    cls: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const element = parent.ownerDocument.createElement(tag);
    element.className = cls;
    if (text !== undefined) {
        element.textContent = text;
    }
    parent.appendChild(element);
    return element;
}

// The lines of a cell that the dictionary separates with "<br>", such as "mon<br>ma<br>mes", one per line.
export function addLines(parent: HTMLElement, text: string): void {
    text.split(/<br\s*\/?>/i).forEach((part, index) => {
        if (index > 0) {
            parent.appendChild(parent.ownerDocument.createElement("br"));
        }
        parent.appendChild(parent.ownerDocument.createTextNode(part.trim()));
    });
}

export function addSvg(parent: HTMLElement, viewBox: string, cls: string, shapes: Shape[]): void {
    const svgNamespace = "http://www.w3.org/2000/svg";
    const svg = parent.ownerDocument.createElementNS(svgNamespace, "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("class", cls);
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attributes] of shapes) {
        const shape = parent.ownerDocument.createElementNS(svgNamespace, tag);
        for (const [name, value] of Object.entries(attributes)) {
            shape.setAttribute(name, value);
        }
        svg.appendChild(shape);
    }
    parent.appendChild(svg);
}

function addFlag(parent: HTMLElement, shapes: Shape[]): void {
    addSvg(parent, "0 0 30 20", "gf-flag", shapes);
}

export function addLanguageLabel(parent: HTMLElement, code: string, cls: string): void {
    const label = add(parent, "span", `gf-label ${cls}`.trim());
    const flag = findLanguage(code)?.flag;
    if (flag) {
        addFlag(label, flag);
    }
    add(label, "span", "gf-code", code.toUpperCase());
}

// A button with an icon drawn in lines on a grid of 24 units. A click with the mouse leaves the focus where it is, so
// that Space in the study tab still shows the answer.
export function addIconButton(
    parent: HTMLElement,
    cls: string,
    title: string,
    shapes: Shape[],
    onClick: () => void,
): HTMLButtonElement {
    const button = add(parent, "button", `gf-icon-button ${cls}`.trim());
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    const stroke = {
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
    };
    addSvg(
        button,
        "0 0 24 24",
        "gf-icon",
        shapes.map(([tag, attributes]) => [tag, { ...attributes, ...stroke }]),
    );
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
        event.stopPropagation();
        onClick();
    });
    return button;
}
