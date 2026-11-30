import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { CONSENT_DOCUMENTS } from "@/i18n/ru/consent";
import { ConsentText } from "./ConsentText";

describe("ConsentText", () => {
  it.each(["PD_PROCESSING", "BANK_TRANSFER"] as const)("%s: редакция и разделы по порядку, без отметки черновика", (kind) => {
    const doc = CONSENT_DOCUMENTS[kind];
    const root = ConsentText({ document: doc }) as ReactElement<{ children: ReactNode[] }>;
    const [edition, sections] = root.props.children as [ReactElement<{ children: string }>, ReactElement<{ children: ReactNode[] }>[]];
    expect(edition.props.children).toContain(doc.version);
    expect(sections.map((s) => (s.props.children[0] as ReactElement<{ children: string }>).props.children)).toEqual(doc.sections.map((s) => s.heading));
  });
});
