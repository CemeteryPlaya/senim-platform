// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DecisionQueue, QueueCard, useQueueDecision } from "@/kit";
import { mount, type Mounted } from "@/kit/test-utils";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

/** Кнопка решения внутри карточки: как форма после успешного ответа — сообщает очереди, откуда решение. */
function Decide({ id }: { id: string }) {
  const decided = useQueueDecision();
  return (
    <span data-decide={id} onClick={(event) => decided?.(event.currentTarget)}>
      {id}
    </span>
  );
}

function Queue({ ids }: { ids: string[] }) {
  return (
    <DecisionQueue count={ids.length} label="Операции" empty={{ title: "Очередь пуста", body: "Новые операции появятся здесь." }}>
      {ids.map((id) => (
        <QueueCard key={id} title={`Операция ${id}`}>
          <Decide id={id} />
        </QueueCard>
      ))}
    </DecisionQueue>
  );
}

const click = (container: HTMLElement, id: string) =>
  act(() => {
    (container.querySelector(`[data-decide="${id}"]`) as HTMLElement).click();
  });

const rerender = (ids: string[]) => act(() => mounted?.root.render(<Queue ids={ids} />));

describe("DecisionQueue в браузере: фокус после решения", () => {
  it("решена средняя — фокус на заголовок карточки, вставшей на её место", () => {
    mounted = mount(<Queue ids={["a", "b", "c"]} />);
    const { container } = mounted;
    // Итог говорит тост со своей живой областью: второй области у очереди нет, иначе диктор прочтёт его дважды.
    expect(container.querySelector('[role="status"]')).toBeNull();

    click(container, "b");
    // Экран обновился (router.refresh): карточки «b» больше нет.
    rerender(["a", "c"]);
    expect(document.activeElement?.textContent).toBe("Операция c");
    expect(document.activeElement?.tagName).toBe("H2");
  });

  it("решена последняя по порядку — фокус на новую последнюю", () => {
    mounted = mount(<Queue ids={["a", "b"]} />);
    click(mounted.container, "b");
    rerender(["a"]);
    expect(document.activeElement?.textContent).toBe("Операция a");
  });

  it("очередь опустела — фокус на заголовок пустого состояния", () => {
    mounted = mount(<Queue ids={["a"]} />);
    click(mounted.container, "a");
    rerender([]);
    expect(document.activeElement?.textContent).toBe("Очередь пуста");
    expect(mounted.container.querySelector("[data-queue]")).toBeNull();
  });

  it("раздел исчез вместе с очередью после решения — фокус на h1 экрана; без решения фокус не трогаем", () => {
    const Page = ({ ids }: { ids: string[] }) => (
      <>
        <h1>Деньги в банке</h1>
        {ids.length > 0 && <Queue ids={ids} />}
      </>
    );
    mounted = mount(<Page ids={["a"]} />);
    click(mounted.container, "a");
    act(() => mounted?.root.render(<Page ids={[]} />));
    expect(document.activeElement?.tagName).toBe("H1");
    mounted.unmount();

    mounted = mount(<Page ids={["a"]} />);
    act(() => mounted?.root.render(<Page ids={[]} />));
    expect(document.activeElement).toBe(document.body);
  });

  it("без решения смена числа карточек фокус не трогает", () => {
    mounted = mount(<Queue ids={["a", "b"]} />);
    const before = document.activeElement;
    rerender(["a", "b", "c"]);
    expect(document.activeElement).toBe(before);
  });
});
