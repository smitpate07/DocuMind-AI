import { useCallback, useEffect, useState } from "react";
import { API_URL } from "@/lib/documind-api";

/** up: ready. degraded: running but a dependency (database, Redis, storage) is failing. down: unreachable. */
export type BackendStatus = "checking" | "up" | "degraded" | "down";

const TIMEOUT_MS = 6000;
const RECHECK_MS = 30000;

/** Polls the backend's /readyz. While it isn't up, checks again every 30s so a notice clears by itself. */
export function useBackendStatus() {
  const [status, setStatus] = useState<BackendStatus>("checking");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    fetch(`${API_URL}/readyz`, { signal: controller.signal, cache: "no-store" })
      .then((res) => !cancelled && setStatus(res.ok ? "up" : res.status === 503 ? "degraded" : "down"))
      .catch(() => !cancelled && setStatus("down"))
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    if (status === "up" || status === "checking") return;
    const interval = setInterval(() => setAttempt((n) => n + 1), RECHECK_MS);
    return () => clearInterval(interval);
  }, [status]);

  const retry = useCallback(() => {
    setStatus("checking");
    setAttempt((n) => n + 1);
  }, []);

  return { status, retry };
}
