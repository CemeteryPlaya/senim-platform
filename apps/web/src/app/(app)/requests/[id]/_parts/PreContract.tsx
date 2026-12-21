import { ru } from "@/i18n/ru";
import { Card, List, ListRow, Money, Section, Stack, StatusChip, Steps } from "@/kit";
import type { Device } from "@/platform/device";
import type { BuyerIdentity } from "../../../_parts/buyer-identity";
import type { FlowView } from "../../../deals/[id]/_parts/flow-view";
import type { BuyerPreView, ProjectCardView, SummaryView } from "./pre-view";
import { AgreeButton, DepositMark, NoDealButton, ProjectApprove, ProjectChanges } from "./PreSteps";

// Доофертные блоки карточки заявки покупателя (флаг preContractFlows): этапы заявки, итог замера, итоговая стоимость перед
// согласием, проект, действие шага (его главная кнопка — в доке) и «Сделка не состоится». Только показ: шаг считает
// `pre-view.ts`.

const t = ru.app.buyerPreContract;

/** Этапы заявки сценария: сценарий строкой и шкала шагов (как `FlowSteps` v1). */
export function PreFlow({ flow }: { flow: FlowView | null }) {
  if (!flow) return null;
  return (
    <Section title={flow.title}>
      <Card>
        <Stack>
          <p className="text-body text-ink">{flow.caption}</p>
          <Steps label={flow.title} items={flow.items} />
        </Stack>
      </Card>
    </Section>
  );
}

/** Строки суммы: расшифровка, итог, срок и гарантия. */
function CostList({ lines, total, rows }: { lines: { title: string; amountTiyn: bigint }[]; total: { label: string; amountTiyn: bigint }; rows: { label: string; value: string }[] }) {
  return (
    <Card padded={false}>
      <List>
        {lines.map((line, i) => (
          <ListRow key={i} label={line.title} value={<Money tiyn={line.amountTiyn} />} />
        ))}
        <ListRow label={total.label} value={<Money tiyn={total.amountTiyn} />} />
        {rows.map((row) => (
          <ListRow key={row.label} label={row.label} value={row.value} />
        ))}
      </List>
    </Card>
  );
}

/** Версия проекта (как `ProjectView` v1): статус, материалы, расшифровка с итогом, срок и гарантия, свой комментарий. */
function ProjectCard({ project }: { project: ProjectCardView }) {
  return (
    <>
      <Card>
        <Stack>
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-headline text-ink">{project.version}</span>
            <StatusChip tone={project.status.tone}>{project.status.text}</StatusChip>
          </p>
          <div className="flex flex-col gap-1">
            <p className="text-sub text-muted">{t.project.materials}</p>
            <p className="text-body whitespace-pre-line text-ink">{project.materials}</p>
          </div>
        </Stack>
      </Card>
      <CostList lines={project.lines} total={{ label: t.project.totalRow, amountTiyn: project.totalTiyn }} rows={project.rows} />
      {project.changeNote && (
        <Card>
          <p className="text-sub text-muted">{t.project.comment}</p>
          <p className="text-body whitespace-pre-line text-ink">{project.changeNote}</p>
        </Card>
      )}
    </>
  );
}

function Summary({ summary }: { summary: SummaryView }) {
  return <CostList lines={summary.lines} total={summary.total} rows={summary.rows} />;
}

/** Блоки шага под «Сейчас»: итог замера, итоговая стоимость перед согласием, проект («Внести изменения» — под ним). */
export function PreSections({ pre, device }: { pre: BuyerPreView; device: Device }) {
  return (
    <>
      {pre.measured && (
        <Section title={t.measured.title}>
          <Card padded={false}>
            <List>
              {pre.measured.map((row) => (
                <ListRow key={row.label} label={row.label} value={row.stacked ? <span className="whitespace-pre-line">{row.value}</span> : row.value} stacked={row.stacked} />
              ))}
            </List>
          </Card>
        </Section>
      )}
      {pre.agree && (
        <Section title={t.agree.title}>
          {pre.agree.terms && <p className="text-body text-ink">{pre.agree.terms}</p>}
          <Summary summary={pre.agree.summary} />
          <p className="text-body text-muted">{pre.agree.payment}</p>
        </Section>
      )}
      {pre.project && (
        <Section title={t.project.title}>
          {pre.project.notes.map((note) => (
            <p key={note} className="text-body text-muted">
              {note}
            </p>
          ))}
          {pre.project.card && <ProjectCard project={pre.project.card} />}
          {pre.block?.kind === "decide" && <ProjectChanges device={device} projectId={pre.block.projectId} />}
        </Section>
      )}
    </>
  );
}

/** «Сделка не состоится» — вторичное, под «Сейчас». */
export function PreSecondary({ pre, device }: { pre: BuyerPreView; device: Device }) {
  return pre.noDeal ? <NoDealButton device={device} measurementId={pre.noDeal.measurementId} fee={pre.noDeal.fee} /> : null;
}

/**
 * Действие шага: подтверждение или кнопка; главная кнопка каждого — в `ActionDock`, поэтому блок ставится последним.
 * `identity` — ФИО и ИИН покупателя: без них согласие на оферту спрашивает их в окне.
 */
export function PreStep({ pre, device, identity }: { pre: BuyerPreView; device: Device; identity: BuyerIdentity }) {
  const block = pre.block;
  if (!block) return null;
  switch (block.kind) {
    case "deposit":
      return <DepositMark device={device} offerId={block.offerId} />;
    case "decide":
      return <ProjectApprove device={device} projectId={block.projectId} afterOffer={block.afterOffer} />;
    case "agree":
      return <AgreeButton requestId={block.requestId} device={device} identity={identity} />;
  }
}
