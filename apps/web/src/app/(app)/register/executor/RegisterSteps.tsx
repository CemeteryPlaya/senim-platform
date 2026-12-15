import { masterRegister } from "@/i18n/ru/app/master-register";
import { identity } from "@/i18n/ru/identity";
import { Card, CityField, Explain, IinField, List, ListRow, Notice, RadioCard, RadioGroup, Section, Stack, TextField, TextLink } from "@/kit";
import { SUGGESTED_CITIES } from "@/modules/requests/client";
import type { Device } from "@/platform/device";
import { SUPPORT_HREF } from "../../_shell/support";
import { LEGAL_FORMS, type AnswerField, type Answers } from "./_parts/schema";
import { stepHref, summaryRows } from "./_parts/steps";

// Поля шагов анкеты мастера — только вид: значения, ошибки и изменения приходят пропсами от RegisterWizard. Постоянных
// подсказок под полями нет; ошибка — сразу у поля.

const t = masterRegister;
const person = identity.clientIdentity;

export type StepErrors = Partial<Record<AnswerField, string>>;

type FieldsProps = {
  answers: Answers;
  errors: StepErrors;
  onChange: (field: AnswerField, value: string) => void;
};

/** Текстовое поле анкеты: значение и ошибка — из анкеты по имени. */
function Field({
  name,
  label,
  answers,
  errors,
  onChange,
  ...rest
}: FieldsProps & { name: AnswerField; label: string; inputMode?: "numeric"; autoComplete: string; maxLength: number }) {
  return (
    <TextField
      label={label}
      name={name}
      value={answers[name]}
      error={errors[name]}
      onChange={(event) => onChange(name, event.target.value)}
      {...rest}
    />
  );
}

/** Шаг 1: как вы работаете — самозанятый, ИП или ТОО (вопрос задан заголовком шага, у группы он же — имя для диктора). */
export function FormFields({ answers, errors, onChange }: FieldsProps) {
  return (
    <RadioGroup legend={t.steps.form} legendHidden error={errors.legalForm}>
      {LEGAL_FORMS.map((form) => (
        <RadioCard
          key={form}
          name="legalForm"
          value={form}
          label={t.form.legalForms[form]}
          {...(form === "SELF_EMPLOYED" ? { description: t.form.descriptions.SELF_EMPLOYED } : {})}
          checked={answers.legalForm === form}
          onChange={() => onChange("legalForm", form)}
        />
      ))}
    </RadioGroup>
  );
}

/**
 * Шаг 2: наименование и подписант по форме работы. Самозанятый — ФИО; ИП — наименование и владелец; ТОО — наименование,
 * БИН, директор и его ИИН. У самозанятого и ИП номер — свой ИИН: уже записан в личности — только последние 4 цифры (отказ
 * сервиса по нему — плашкой под ними); нет — поле «Ваш ИИН (12 цифр)», под ним при «ИИН уже в другом профиле» — ссылка
 * «Написать в поддержку».
 */
export function NameFields({ answers, errors, onChange, ownIinLast4 }: FieldsProps & { ownIinLast4: string | null }) {
  const form = answers.legalForm === "" ? "SELF_EMPLOYED" : answers.legalForm;
  const props = { answers, errors, onChange };
  return (
    <Stack gap="section">
      <Field {...props} name="legalName" label={t.name.legalName[form]} autoComplete={form === "SELF_EMPLOYED" ? "name" : "organization"} maxLength={200} />
      {form === "TOO" ? (
        <IinField label={t.name.bin} name="binIin" kind="bin" defaultValue={answers.binIin} error={errors.binIin} onValueChange={(digits) => onChange("binIin", digits)} />
      ) : ownIinLast4 !== null ? (
        <Stack gap="tight">
          <Card padded={false}>
            <List>
              <ListRow label={t.name.ownIin} value={t.check.masked(ownIinLast4)} />
            </List>
          </Card>
          {errors.ownIin && (
            <Notice tone="danger" live>
              {errors.ownIin}
            </Notice>
          )}
        </Stack>
      ) : (
        <div className="flex flex-col">
          <IinField label={identity.registration.ownIinLabel} name="ownIin" kind="iin" defaultValue={answers.ownIin} error={errors.ownIin} onValueChange={(digits) => onChange("ownIin", digits)} />
          {errors.ownIin === person.iinTaken && <TextLink href={SUPPORT_HREF}>{person.supportLink}</TextLink>}
        </div>
      )}
      {form === "IP" && (
        <Section title={t.name.owner.title}>
          <Field {...props} name="ownerName" label={t.name.owner.name} autoComplete="name" maxLength={120} />
        </Section>
      )}
      {form === "TOO" && (
        <Section title={t.name.director.title}>
          <p className="text-body text-muted">{t.name.director.lead}</p>
          <Stack gap="section">
            <Field {...props} name="directorName" label={t.name.director.name} autoComplete="off" maxLength={120} />
            <IinField label={t.name.director.iin} name="directorIin" kind="iin" defaultValue={answers.directorIin} error={errors.directorIin} onValueChange={(digits) => onChange("directorIin", digits)} />
          </Stack>
        </Section>
      )}
    </Stack>
  );
}

/** Шаг 3: город и опыт (района и адреса мастерской нет, ADR-016). */
export function PlaceFields(props: FieldsProps) {
  return (
    <Stack gap="section">
      <CityField label={t.place.city} name="city" suggestions={SUGGESTED_CITIES} value={props.answers.city} onChange={(city) => props.onChange("city", city)} maxLength={100} error={props.errors.city} />
      <Field {...props} name="yearsExperience" label={t.place.experience} inputMode="numeric" autoComplete="off" maxLength={2} />
    </Stack>
  );
}

/**
 * Шаг 4: сводка — каждая строка ведёт на свой шаг; номера — последние 4 цифры. Последняя строка — почта: подтверждённый
 * адрес или «Не указана» (тогда главное действие шага — «Добавить почту»); `undefined` — адрес не прочитать, строки нет.
 */
export function CheckSummary({ answers, ownIinLast4, email }: { answers: Answers; ownIinLast4: string | null; email: string | null | undefined }) {
  return (
    <Stack>
      <Card padded={false}>
        <List>
          {summaryRows(answers, ownIinLast4).map((row) => (
            <ListRow key={row.label} label={row.label} value={row.value} href={stepHref(row.step)} stacked />
          ))}
          {email !== undefined && <ListRow label={t.check.email} value={email ?? t.check.noEmail} stacked />}
        </List>
      </Card>
      <p className="text-sub text-muted">{t.check.footnote}</p>
    </Stack>
  );
}

/** Пояснение шага: на первом — как проходит проверка, на втором — кто увидит данные. */
export function StepExplain({ kind, device }: { kind: "form" | "name"; device: Device }) {
  const e = t[kind].explain;
  return (
    // Кнопка пояснения встаёт по левой линии текста, а не по центру растянутой колонки.
    <div>
      <Explain label={e.label} title={e.title} device={device}>
        <p>{e.body}</p>
      </Explain>
    </div>
  );
}
