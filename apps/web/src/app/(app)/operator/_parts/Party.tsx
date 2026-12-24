import { TextLink } from "@/kit";
import { formatPhone } from "@/modules/identity";

/**
 * Человек для оператора: имя, под ним телефон полностью, ссылкой «позвонить» (решение владельца 22.11.2026: оператор сверяет
 * данные и звонит для уточнения). Одна строка списка на человека.
 */
export function Party({ name, phone }: { name: string; phone: string }) {
  return (
    <span className="flex flex-col items-start">
      <span>{name}</span>
      <TextLink href={`tel:${phone}`}>
        <span className="tabular-nums">{formatPhone(phone)}</span>
      </TextLink>
    </span>
  );
}
