"use server";

import { requireUser } from "@/modules/identity";
import { completeSiteMeasurement, completeSiteMeasurementSchema } from "@/modules/requests";
import { action } from "@/platform/action";

// Действие экрана замера (v2): та же схема и та же функция модуля requests, что у v1 (`completeSiteMeasurementAction`).
// Права на замер (свой замер, статус, сценарий заявки и флаг preContractFlows) проверяет модуль; повтор и гонка — отказ
// модуля (условный UPDATE по статусу), второго эффекта нет.

export const completeSiteMeasurementAction = action("app.measurer.completeSiteMeasurement", completeSiteMeasurementSchema, async (input) => {
  const user = await requireUser("MEASURER");
  await completeSiteMeasurement(user, input);
});
