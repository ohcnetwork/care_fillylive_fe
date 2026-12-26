import { wait } from "@/lib/abort";
import type { Host } from "@/lib/host";
import { isPartOfPage } from "@/page/names";

const QUIET_MS = 100;
/** Background refreshes are common in CARE; don't wait for them this long. */
const PATIENCE_MS = 1_200;
const LIMIT_MS = 6_000;

const targetOf = (record: MutationRecord) =>
  record.target instanceof Element
    ? record.target
    : record.target.parentElement;

/**
 * Waits until CARE has finished reacting: no page change under way, no save
 * under way, no data loading, and nothing still moving. Usually that is far
 * quicker than any fixed delay, and a slow save is waited for. `enough` ends
 * the wait early, for when CARE itself is made to wait.
 */
export async function settle(
  { router, queryClient }: Host,
  signal: AbortSignal,
  enough = () => false,
) {
  const started = performance.now();
  let changed = started;
  const observer = new MutationObserver((records) => {
    if (records.some((record) => isPartOfPage(targetOf(record)!)))
      changed = performance.now();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });

  try {
    while (!signal.aborted) {
      await wait(30, signal);
      if (enough()) return;
      const now = performance.now();
      const elapsed = now - started;
      if (elapsed > LIMIT_MS) return;
      if (router.state.isLoading || queryClient.isMutating()) continue;
      if (elapsed > PATIENCE_MS * 2) return;
      if (now - changed < QUIET_MS) continue;
      if (!queryClient.isFetching() || elapsed > PATIENCE_MS) return;
    }
  } finally {
    observer.disconnect();
  }
}
