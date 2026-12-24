/** Загрузка с правом прервать её: обещание завершается всегда (ошибки — внутри), иначе место в очереди не освободится. */
type Run = (signal: AbortSignal) => Promise<void>;

/**
 * Очередь загрузок одного поля: `limit` идут сразу, остальные ждут по порядку. На слабой связи десяток отправок разом
 * не доходит ни одной.
 */
export function createUploadQueue(limit: number) {
  let waiting: { id: string; run: Run }[] = [];
  const running = new Map<string, AbortController>();

  function next() {
    while (running.size < limit) {
      const job = waiting.shift();
      if (!job) return;
      const controller = new AbortController();
      running.set(job.id, controller);
      void job.run(controller.signal).finally(() => {
        running.delete(job.id);
        next();
      });
    }
  }

  return {
    push(id: string, run: Run) {
      waiting.push({ id, run });
      next();
    },
    /** Ждущая не начнётся, идущая прервётся. */
    cancel(id: string) {
      waiting = waiting.filter((job) => job.id !== id);
      running.get(id)?.abort();
    },
    cancelAll() {
      waiting = [];
      for (const controller of running.values()) controller.abort();
    },
  };
}
