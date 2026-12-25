/** Якоря разделов «Помощи» (`/help#<якорь>`): на них ссылаются главная покупателя и экраны сделок. */
export const HELP_ANCHORS = {
  how: "how",
  price: "price",
  money: "money",
  notFit: "not-fit",
  broken: "broken",
  cancel: "cancel",
  contacts: "contacts",
  change: "change-data",
  /** Публичная оферта и политика конфиденциальности (у гостя они ещё и в подвале). */
  documents: "documents",
  support: "support",
} as const;

export type HelpAnchor = (typeof HELP_ANCHORS)[keyof typeof HELP_ANCHORS];

/** Якоря «Помощи» мастера (`/help#<якорь>`): свой набор вопросов, покупатель их не видит. */
export const MASTER_HELP_ANCHORS = {
  requests: "requests",
  price: "price",
  money: "money",
  dispute: "dispute",
  contacts: "contacts",
  change: "change-data",
  documents: "documents",
  support: "support",
} as const;

export type MasterHelpAnchor = (typeof MASTER_HELP_ANCHORS)[keyof typeof MASTER_HELP_ANCHORS];
