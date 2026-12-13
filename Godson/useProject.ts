import { ApiError } from "./api";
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

  // Invalidate outstanding work on navigation or cancellation. A late step
  // must never overwrite a newer run or drive another project's progress.
  const operation = useRef(0);
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const read = ++reads.current;
    setLoading(true);
    setError("");
    try {
      const result = (await apiV1(
        `/projects/${encodeURIComponent(token)}/analysis/latest`,
      )) as AnalysisLatest;
      if (alive.current && read === reads.current) setLatest(result);
    } catch (e) {
      if (!alive.current || read !== reads.current) return;
      if (e instanceof ApiError && e.status === 404) setLatest(null);
      else {
        if (e instanceof ApiError && [401,403].includes(e.status)) setLatest(null);
        setError(e instanceof Error ? e.message : "Could not load analysis.");
      }
    } finally {
      if (alive.current && read === reads.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    setLatest(null);
    setNotice("");
    setBusy(false);
    void refresh();
    return () => { operation.current++; reads.current++; };
  }, [refresh,revision]);

  useEffect(() => {
    apiV1("/meta")
      .then((value) => {
        if (alive.current) setMeta(value as Meta);
      })
      .catch(() => undefined);
  }, []);

  const progressAnalysis = useCallback(async (mode: "deterministic" | "semantic", resume?: AnalysisLatest) => {
    const current = ++operation.current;
    const active = () => alive.current && current === operation.current;
    const base = `/projects/${encodeURIComponent(token)}/analysis`;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const started = resume ?? (await apiV1(base,"POST",{revision,mode})) as AnalysisLatest;
      if (!active()) return false;
      if (!resume) setLatest({...started,stale:false,project_revision:revision});
      let status = started.run.status;
      for (let steps=0; mode==="semantic" && status==="running" && steps<120; steps++) {
        const progress = await apiV1(`${base}/${encodeURIComponent(started.run.id)}/step`,
          "POST",{revision}) as {status:string;semantic:AnalysisLatest["semantic"]};
        if (!active()) return false;
        status = progress.status;
        setLatest(previous => previous?.run.id===started.run.id
          ? {...previous,run:{...previous.run,status:progress.status},semantic:progress.semantic}
          : previous);
        setNotice(`Semantic analysis · ${progress.semantic?.coverage.classified ?? 0}/${progress.semantic?.coverage.candidates ?? 0} pairs classified.`);
      }
      await refresh();
      if (!active()) return false;
      setNotice(mode !== "semantic" ? "Analysis complete."
        : status === "partial" ? "Semantic analysis is partial. Review the coverage and warnings below."
        : status === "running" ? "Analysis paused at the request budget. Continue it to resume."
        : status === "complete" || status === "succeeded" ? "Semantic analysis complete. Review each comparison below. No decisions were changed."
        : `Semantic analysis ${status || "finished"}.`);
      return true;
    } catch (e) {
      if (!active()) return false;
      // Recover the committed state without replaying an uncertain mutation.
      await refresh();
      if (active()) setError(e instanceof Error ? e.message : "Analysis interrupted. Check progress before continuing.");
      return false;
    } finally {
      if (active()) setBusy(false);
    }
  }, [token,revision,refresh]);

  const runAnalysis = useCallback((mode: "deterministic" | "semantic") =>
    progressAnalysis(mode),[progressAnalysis]);

  const continueAnalysis = useCallback(async () => {
    if (!latest || latest.run.mode !== "semantic" || latest.run.status !== "running") return false;
    return progressAnalysis("semantic",latest);
  }, [latest,progressAnalysis]);

  const cancelAnalysis = useCallback(async () => {
    if (!latest || latest.run.mode !== "semantic" || latest.run.status !== "running") return false;
    const current=++operation.current;
    setBusy(true);
    setError("");
    try {
      await apiV1(`/projects/${encodeURIComponent(token)}/analysis/${encodeURIComponent(latest.run.id)}/cancel`, "POST", { revision });
      if (current!==operation.current) return false;
      await refresh();
      if (current===operation.current) setNotice("Semantic analysis cancelled. Its completed comparisons are preserved.");
      return true;
    } catch (e) {
      if (current===operation.current) await refresh();
      if (current===operation.current) setError(e instanceof Error ? e.message : "Could not cancel semantic analysis.");
      return false;
    } finally {
      if (current===operation.current) setBusy(false);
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
