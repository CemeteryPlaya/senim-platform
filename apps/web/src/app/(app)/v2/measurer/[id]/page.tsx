import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ru } from "@/i18n/ru";
import { Card, KeyValueList, List, ListRow, MapLink, Notice, PageTitle, Section, Split, Stack } from "@/kit";
import type { CurrentUser } from "@/modules/identity";
import { getSiteMeasurement, type SiteMeasurementView } from "@/modules/requests";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { requireV2User } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { doneRows, visitDetails } from "../_parts/visit-view";
import { VisitForm } from "./_parts/VisitForm";

const t = ru.app.measurer.visit;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { params: Promise<{ id: string }> };

/** Свой замер; чужой и несуществующий — 404 (модуль отвечает NOT_FOUND на оба). */
async function load(user: CurrentUser, id: string): Promise<SiteMeasurementView> {
  try {
    return await getSiteMeasurement(user, id);
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

/** Что в заявке — строками «подпись — значение», адрес выезда (если есть) — со ссылками на карты. */
function RequestFacts({ sm }: { sm: SiteMeasurementView }) {
  return (
    <Section title={t.request}>
      <Card padded={false}>
        <List>
          {visitDetails(sm.request).map((row) => (
            <ListRow
              key={row.label}
              label={row.label}
              value={
                row.map ? (
                  <span className="flex flex-col items-start">
                    <span>{row.value}</span>
                    <MapLink point={row.map.point} address={row.map.address} />
                  </span>
                ) : (
                  row.value
                )
              }
              stacked={row.stacked}
            />
          ))}
        </List>
      </Card>
    </Section>
  );
}

/** Итог отправленного замера: плашка и размеры с заметками. Действия нет. */
function Done({ sm }: { sm: SiteMeasurementView }) {
  return (
    <Section title={t.formTitle}>
      <Notice tone="info" title={t.done.title}>
        {t.done.body}
      </Notice>
      <Card padded={false}>
        <KeyValueList items={doneRows(sm)} />
      </Card>
    </Section>
  );
}

/**
 * Замер помещения (сценарий «Замерщик» до оферты): что в заявке и адрес выезда, форма результата — размеры, заметки, фото;
 * единственное действие — «Отправить замер» (док на телефоне, с подтверждением). После отправки — только итог. «Назад» —
 * «Мои замеры». Флаг preContractFlows выключен — экрана нет (404), как в v1.
 */
export default async function SiteVisitPage({ params }: Props) {
  if (!isEnabled("preContractFlows")) notFound();
  const { id } = await params;
  const user = await requireV2User(to(`/measurer/${encodeURIComponent(id)}`), "MEASURER");
  const [sm, device] = await Promise.all([load(user, id), getDevice()]);
  const title = ru.requests.requestTitle(sm.request.number, sm.request.title);
  const result = sm.status === "DONE" ? <Done sm={sm} /> : <VisitForm siteMeasurementId={sm.id} device={device} />;
  return (
    <Stack gap="section">
      <PageTitle title={title} back={{ href: to("/measurer"), label: t.back }} />
      {/* Компьютер: форма слева, заявка справа. Телефон: сначала что в заявке, форма и её док — последними. */}
      {device === "desktop" ? <Split main={<Stack gap="section">{result}</Stack>} aside={<RequestFacts sm={sm} />} /> : <RequestFacts sm={sm} />}
      {device === "mobile" && result}
    </Stack>
  );
}
