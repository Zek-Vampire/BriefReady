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
        const started = (await apiV1(`/projects/${encodeURIComponent(token)}/analysis`, "POST", {
          revision,
          mode,
        })) as AnalysisLatest;
        if (alive.current) setLatest({ ...started, stale: false, project_revision: revision });
        let status = started.run?.status;
        let steps = 0;
        while (mode === "semantic" && status === "running" && steps < 120) {
          const progress = (await apiV1(
            `/projects/${encodeURIComponent(token)}/analysis/${encodeURIComponent(started.run.id)}/step`,
            "POST",
            { revision },
          )) as { status: string; semantic: AnalysisLatest["semantic"] };
          status = progress.status;
          steps++;
          if (alive.current) {
            setLatest((current) => current
              ? { ...current, run: { ...current.run, status }, semantic: progress.semantic }
              : current);
            setNotice(`Semantic analysis: ${status} · ${progress.semantic?.coverage.classified ?? 0}/${progress.semantic?.coverage.candidates ?? 0} pairs classified.`);
          }
        }
        await refresh();
        if (alive.current) setNotice(mode === "semantic"
          ? status === "partial"
            ? "Semantic analysis is partial. Review the coverage and warnings below."
            : status === "running"
              ? "Analysis paused at the request budget. Continue it to resume."
              : status === "complete" || status === "succeeded"
                ? "Semantic analysis complete. Review each comparison below. No decisions were changed."
                : `Semantic analysis ${status || "finished"}.`
          : "Analysis complete.");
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

  const continueAnalysis = useCallback(async () => {
    if (!latest || latest.run.mode !== "semantic" || latest.run.status !== "running") return false;
    setBusy(true); setError(""); setNotice("");
    try {
      let status = latest.run.status;
      let steps = 0;
      while (status === "running" && steps < 120) {
        const progress = (await apiV1(
          `/projects/${encodeURIComponent(token)}/analysis/${encodeURIComponent(latest.run.id)}/step`,
          "POST", { revision },
        )) as { status: string; semantic: AnalysisLatest["semantic"] };
        status = progress.status; steps++;
        if (alive.current) {
          setLatest((current) => current ? { ...current, run: { ...current.run, status }, semantic: progress.semantic } : current);
          setNotice(`Semantic analysis: ${status} · ${progress.semantic?.coverage.classified ?? 0}/${progress.semantic?.coverage.candidates ?? 0} pairs classified.`);
        }
      }
      await refresh();
      return true;
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Could not continue semantic analysis.");
      return false;
    } finally { if (alive.current) setBusy(false); }
  }, [latest, token, revision, refresh]);

  const cancelAnalysis = useCallback(async () => {
    if (!latest || latest.run.mode !== "semantic" || latest.run.status !== "running") return false;
    setError("");
    try {
      await apiV1(`/projects/${encodeURIComponent(token)}/analysis/${encodeURIComponent(latest.run.id)}/cancel`, "POST", { revision });
      await refresh();
      if (alive.current) setNotice("Semantic analysis cancelled. Its completed comparisons are preserved.");
      return true;
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Could not cancel semantic analysis.");
      return false;
    }
  }, [latest, token, revision, refresh]);

  const reviewComparison = useCallback(async (runId: string, pairId: string, action: ReviewAction, note: string) => {
    setError(""); setNotice("");
    try {
      const result = (await apiV1(
        `/projects/${encodeURIComponent(token)}/analysis/${encodeURIComponent(runId)}/comparisons/${encodeURIComponent(pairId)}/review`,
        "POST", { revision, action, note },
      )) as { semantic: AnalysisLatest["semantic"] };
      setLatest((current) => current ? { ...current, semantic: result.semantic } : current);
      if (alive.current) setNotice("Comparison review saved. Requirements remain unchanged.");
      return true;
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Could not review comparison.");
      return false;
    }
  }, [token, revision]);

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
    continueAnalysis,
    cancelAnalysis,
    reviewComparison,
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
