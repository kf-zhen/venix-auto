import { useEffect, useState } from "react";
import type { BatchItem } from "../core/batch/runner";

/** The batch's jobs as they change; null until the server has sent the list. */
export function useBatchItems(): BatchItem[] | null {
  const [items, setItems] = useState<BatchItem[] | null>(null);
  useEffect(() => {
    // EventSource reconnects on its own when the server restarts.
    const source = new EventSource("/api/batch/events");
    source.addEventListener("items", (e) => setItems(JSON.parse((e as MessageEvent<string>).data) as BatchItem[]));
    return () => source.close();
  }, []);
  return items;
}
