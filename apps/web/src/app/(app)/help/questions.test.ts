import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { dealHelpItems } from "../deals/_parts/help-items";
import { HELP_ANCHORS, MASTER_HELP_ANCHORS } from "./anchors";
import { helpItem, masterHelpItem } from "./questions";

const h = ru.app.profile.help;

describe("вопросы блоков помощи — дословно заголовки разделов «Помощи»", () => {
  it("экраны сделок: «Где мои деньги?» и «Мебель не такая, как договаривались…» — со ссылками на разделы", () => {
    expect(dealHelpItems()).toEqual([
      { question: "Где мои деньги?", href: "/help#money" },
      { question: h.notFit.title, href: "/help#not-fit" },
    ]);
  });

  it("мебель принята — вместо вопроса о недостатках (спор уже не открыть) «Мебель сломалась после приёмки»", () => {
    expect(dealHelpItems("CLIENT", true)[1]).toEqual({ question: h.broken.title, href: "/help#broken" });
  });

  it("экраны сделок мастера: вопросы — заголовки разделов «Помощи» мастера, ссылки на те же якоря", () => {
    const m = ru.app.masterProfile.help;
    expect(dealHelpItems("EXECUTOR")).toEqual([
      { question: m.money.title, href: "/help#money" },
      { question: m.dispute.title, href: "/help#dispute" },
    ]);
    expect(masterHelpItem(MASTER_HELP_ANCHORS.requests)).toEqual({ question: m.requests.title, href: "/help#requests" });
  });

  it("каждый якорь — заголовок своего раздела", () => {
    expect(helpItem(HELP_ANCHORS.how)).toEqual({ question: h.how.title, href: "/help#how" });
    expect(helpItem(HELP_ANCHORS.price).question).toBe(h.price.title);
    expect(helpItem(HELP_ANCHORS.money).question).toBe(h.money.title);
  });
});
