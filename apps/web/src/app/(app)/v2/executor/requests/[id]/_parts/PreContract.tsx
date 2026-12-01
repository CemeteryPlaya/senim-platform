import { ru } from "@/i18n/ru";
import { Card, List, ListRow, Money, Section, Stack, StatusChip, Steps } from "@/kit";
import type { Device } from "@/platform/device";
import type { FlowView } from "../../../../deals/[id]/_parts/flow-view";
import type { PreBlock, ProjectBlock, PreView } from "./pre-view";
import { CompleteForm, DepositConfirm, NoDealButton, ProjectForm, ScheduleForm } from "./PreContractSteps";

// Доофертные блоки экрана заявки мастера (флаг preContractFlows): этапы заявки, проект (отправленный или утверждённый),
// действие шага (его главная кнопка — в доке) и «Сделка не состоялась». Только показ: шаг считает `pre-view.ts`.

const t = ru.app.masterPreContract.project;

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

/** Версия проекта (как `ProjectView` v1): статус, материалы, расшифровка с итогом, срок и гарантия, комментарий покупателя. */
export function ProjectCard({ project }: { project: Extract<ProjectBlock, { kind: "view" }> }) {
  return (
    <Section title={t.title}>
      <Card>
        <Stack>
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-headline text-ink">{project.version}</span>
            <StatusChip tone={project.status.tone}>{project.status.text}</StatusChip>
          </p>
          <div className="flex flex-col gap-1">
            <p className="text-sub text-muted">{t.materials}</p>
            <p className="text-body whitespace-pre-line text-ink">{project.materials}</p>
          </div>
        </Stack>
      </Card>
      <Card padded={false}>
        <List>
          {project.lines.map((line, i) => (
            <ListRow key={i} label={line.title} value={<Money tiyn={line.amountTiyn} />} />
          ))}
          <ListRow label={t.totalRow} value={<Money tiyn={project.totalTiyn} />} />
          {project.rows.map((row) => (
            <ListRow key={row.label} label={row.label} value={row.value} />
          ))}
        </List>
      </Card>
      {project.changeNote && (
        <Card>
          <p className="text-sub text-muted">{t.comment}</p>
          <p className="text-body whitespace-pre-line text-ink">{project.changeNote}</p>
        </Card>
      )}
    </Section>
  );
}

/** Действие шага: форма или подтверждение; главная кнопка каждого — в `ActionDock`, поэтому блок ставится последним. */
export function PreStep({ block, device }: { block: PreBlock | null; device: Device }) {
  if (!block) return null;
  switch (block.kind) {
    case "deposit":
      return <DepositConfirm device={device} offerId={block.offerId} />;
    case "schedule":
      return <ScheduleForm offerId={block.offerId} />;
    case "complete":
      return <CompleteForm measurementId={block.measurementId} />;
    case "project":
      return block.project.kind === "form" ? (
        <ProjectForm offerId={block.project.offerId} initial={block.project.initial} isNewVersion={block.project.isNewVersion} />
      ) : (
        <ProjectCard project={block.project} />
      );
  }
}

/** Проект на шаге ожидания и «Сделка не состоялась» (вторичное, под «Сейчас»). */
export function PreExtras({ pre, device }: { pre: PreView; device: Device }) {
  return (
    <>
      {pre.shownProject && <ProjectCard project={pre.shownProject} />}
      {pre.noDeal && <NoDealButton device={device} measurementId={pre.noDeal.measurementId} />}
    </>
  );
}
