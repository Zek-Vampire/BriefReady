import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnalysisLatest,
  apiV1,
  Finding,
  Meta,
} from "../Anushree/compiler";

export type ReviewAction = "accept" | "dismiss" | "resolve";

export interface Summary {
  open: number;
  high: number;
  critical: number;
  total: number;
  qualityAverage: number | null;
  stale: boolean;
}

function summarise(latest: AnalysisLatest): Summary {
  const open = latest.findings.filter((f) => f.status === "open");
  return {
    open: open.length,
    high: open.filter((f) => f.severity === "High").length,
    critical: open.filter((f) => f.severity === "Critical").length,
    total: latest.findings.length,
    qualityAverage: latest.counts.quality_average,
    stale: latest.stale,
  };
}

/**
 * Owns the v1 analysis state for one project revision.
 *
 * The legacy surface returns a whole new projection for every mutation; the intelligence
 * surface does not mutate the project at all, so it keeps its own state and simply reloads
 * after a run. `revision` is sent with every mutation so the server can reject a stale view.
 */
export function useIntelligence(token: string, revision: number) {
  const [latest, setLatest] = useState<AnalysisLatest | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = (await apiV1(
        `/projects/${encodeURIComponent(token)}/analysis/latest`,
      )) as AnalysisLatest;
      if (alive.current) setLatest(result);
    } catch {
      // 404 simply means nothing has been analysed yet; that is an empty state, not an error.
      if (alive.current) setLatest(null);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    apiV1("/meta")
      .then((value) => {
        if (alive.current) setMeta(value as Meta);
      })
      .catch(() => undefined);
  }, []);

  const runAnalysis = useCallback(
    async (mode: "deterministic" | "semantic") => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await apiV1(`/projects/${encodeURIComponent(token)}/analysis`, "POST", {
          revision,
          mode,
        });
        await refresh();
        if (alive.current)
          setNotice(
            mode === "semantic"
              ? "Analysis complete, including the AI review."
              : "Analysis complete.",
          );
        return true;
      } catch (e) {
        if (alive.current)
          setError(e instanceof Error ? e.message : "Analysis failed. Retry.");
        return false;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [token, revision, refresh],
  );

  const review = useCallback(
    async (id: string, action: ReviewAction, note: string) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const result = (await apiV1(
          `/projects/${encodeURIComponent(token)}/findings/${encodeURIComponent(id)}`,
          "POST",
          { revision, action, note },
        )) as { finding: Finding };
        setLatest((current) =>
          current
            ? {
                ...current,
                findings: current.findings.map((f) =>
                  f.id === result.finding.id ? result.finding : f,
                ),
                counts: current.counts,
              }
            : current,
        );
        if (alive.current)
          setNotice(
            action === "accept"
              ? "Finding acknowledged."
              : action === "dismiss"
                ? "Finding dismissed with your note."
                : "Finding resolved with your note.",
          );
        return true;
      } catch (e) {
        if (alive.current)
          setError(e instanceof Error ? e.message : "Could not review the finding.");
        return false;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [token, revision],
  );

  return {
    latest,
    meta,
    loading,
    busy,
    error,
    notice,
    refresh,
    runAnalysis,
    review,
    summary: latest ? summarise(latest) : null,
  };
}

/** Read-only counts for the Definition-of-done panel and the draft banner. */
export function useFindingSummary(token: string, revision: number) {
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    let alive = true;
    apiV1(`/projects/${encodeURIComponent(token)}/analysis/latest`)
      .then((value) => {
        if (alive) setSummary(summarise(value as AnalysisLatest));
      })
      .catch(() => {
        if (alive) setSummary(null);
      });
    return () => {
      alive = false;
    };
  }, [token, revision]);
  return summary;
}
