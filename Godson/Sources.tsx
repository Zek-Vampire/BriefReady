import { confirmAction } from "./questionDialog";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy as CopyIcon,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from "lucide-react";
import {
  apiV1,
  apiUpload,
  Project,
  SegmentPage,
  SourceDetail,
  SourceEvidence,
  SourceExtraction,
  SourceListing,
  SourceSegment,
  SourceText,
  SourceVersionView,
} from "../Anushree/compiler";
import { Badge, Empty } from "./Controls";
import "./sources.css";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.xlsx,.csv";
const EXTENSIONS = ["pdf", "docx", "txt", "md", "xlsx", "csv"];

function bytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function sourceLimits(limits: any): string {
  const parts: string[] = [];
  if (Number.isFinite(limits?.upload_bytes)) parts.push(`${bytes(limits.upload_bytes)} per file`);
  if (Number.isFinite(limits?.extracted_characters))
    parts.push(`${Number(limits.extracted_characters).toLocaleString()} extracted characters`);
  if (Number.isFinite(limits?.pdf_pages)) parts.push(`${Number(limits.pdf_pages)} PDF pages`);
  if (Number.isFinite(limits?.sheet_rows))
    parts.push(`${Number(limits.sheet_rows).toLocaleString()} rows per sheet`);
  if (Number.isFinite(limits?.csv_rows))
    parts.push(`${Number(limits.csv_rows).toLocaleString()} CSV rows`);
  return parts.length ? parts.join(", ") : "no additional limits are reported by this server";
}

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function locatorLabel(segment: SourceSegment) {
  const at = segment.locator || {};
  if (typeof at.page === "number") return `Page ${at.page}`;
  if (typeof at.cell === "string") return `${at.sheet ?? "sheet"} · ${at.cell}`;
  if (typeof at.sheet === "string") return `${at.sheet} · row ${at.row ?? "?"}`;
  if (typeof at.paragraph === "number")
    return `¶ ${at.paragraph}${at.style ? ` · ${at.style}` : ""}`;
  if (typeof at.line === "number")
    return at.lines > 1 ? `Lines ${at.line}–${at.line + at.lines - 1}` : `Line ${at.line}`;
  return segment.kind;
}

function quoteOf(segment: SourceSegment) {
  return segment.text.length > 2000 ? segment.text.slice(0, 2000) : segment.text;
}

async function extractInWorker(file: File, ext: string, signal: AbortSignal): Promise<any> {
  const buffer = await file.arrayBuffer();
  if (signal.aborted) throw new DOMException("Extraction cancelled.", "AbortError");
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./extractWorker.ts", import.meta.url), { type: "module" });
    const id = crypto.randomUUID();
    const timer = setTimeout(() => fail("Browser extraction timed out."), 30_000);
    const abort = () => fail("Browser extraction cancelled.");
    function close() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    }
    function fail(message: string) {
      close();
      reject(new Error(message));
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event) => {
      if (event.data?.ok) {
        close();
        resolve(event.data.result);
      } else fail(event.data?.error || "Browser extraction failed.");
    };
    worker.onerror = (error) => fail(error.message || "Browser extraction failed.");
    worker.onmessageerror = () => fail("The extraction result could not be read.");
    try {
      worker.postMessage({ id, ext, buffer }, [buffer]);
    } catch {
      fail("The document could not be sent to the extraction worker.");
    }
  });
}

function citationContext() {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  function value(key: string) {
    const id = params.get(key);
    return id && /^[A-Za-z0-9_-]{1,160}$/.test(id) ? id : "";
  }
  return { source: value("source"), version: value("version"), extraction: value("extraction") };
}

export function Sources({ token, project }: { token: string; project: Project }) {
  const [linkedRequirement,linkRequirement]=useState("");
  const [drift,setDrift]=useState<{source:string;changes:string[]}|null>(null);
  const [listing, setListing] = useState<SourceListing | null>(null);
  const [detail, setDetail] = useState<SourceDetail | null>(null);
  const [context] = useState(citationContext);
  const [selected, setSelected] = useState(context.source);
  const [versionId, setVersionId] = useState(context.version);
  const [segments, setSegments] = useState<SegmentPage | null>(null);
  const [text, setText] = useState<SourceText | null>(null);
  const [pane, setPane] = useState<"segments" | "text">(context.extraction ? "text" : "segments");
  const [kind, setKind] = useState("");
  const [pageNo, setPageNo] = useState<number | null>(null);
  const [sheet, setSheet] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [distinct,setDistinct]=useState(false);
  const [verified, setVerified] = useState<SourceEvidence | null>(null);
  const [checking, setChecking] = useState("");
  const [extractions, setExtractions] = useState<SourceExtraction[]>([]);
  const [preferredExtractionId, setPreferredExtractionId] = useState<string | null>(null);
  const [selectedExtraction, setSelectedExtraction] = useState<string | null>(null);
  const [extractionLoading, setExtractionLoading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const transfer = useRef<AbortController | null>(null);
  const [uploadStage, setUploadStage] = useState("Uploading");
  useEffect(() => () => transfer.current?.abort(), []);

  const root = `/projects/${encodeURIComponent(token)}/sources`;

  const load = useCallback(async () => {
    setError("");
    try {
      setListing(await apiV1(root));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the source library.");
    }
  }, [root]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setSegments(null);
      setText(null);
      return;
    }
    let live = true;
    apiV1(`${root}/${encodeURIComponent(selected)}`)
      .then((value: SourceDetail) => {
        if (!live) return;
        setDetail(value);
        const current =
          value.source.current_version_id ||
          value.versions[value.versions.length - 1]?.id ||
          "";
        setVersionId((previous) =>
          value.versions.some((v) => v.id === previous) ? previous : current,
        );
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load this source.");
      });
    return () => {
      live = false;
    };
  }, [root, selected]);

  useEffect(() => {
    setKind("");
    setPageNo(null);
    setSheet("");
    setOffset(0);
    setText(null);
    setSegments(null);
    setVerified(null);
    setError("");
  }, [versionId, selectedExtraction]);

  useEffect(() => {
    if (!selected || !versionId || detail?.source.id !== selected) return;
    let live = true;
    setExtractionLoading(true);
    apiV1(
      `${root}/${encodeURIComponent(selected)}/versions/${encodeURIComponent(versionId)}/extractions`,
    )
      .then((value: { attempts: SourceExtraction[]; preferred: string | null }) => {
        if (!live) return;
        setExtractions(value.attempts);
        setPreferredExtractionId(value.preferred || null);
        setSelectedExtraction(value.attempts.some((attempt) => attempt.id === context.extraction)
          ? context.extraction : value.preferred || null);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load extraction history.");
      })
      .finally(() => {
        if (live) setExtractionLoading(false);
      });
    return () => {
      live = false;
    };
  }, [root, selected, versionId, detail?.source.id, context.extraction]);

  useEffect(() => {
    if (!selected || !versionId || pane !== "segments") return;
    const active = detail?.versions.find((item) => item.id === versionId);
    if (!active || active.status !== "extracted") {
      setSegments(null);
      return;
    }
    let live = true;
    const query = new URLSearchParams({ limit: "50", offset: String(offset) });
    if (kind) query.set("kind", kind);
    if (pageNo !== null) query.set("page", String(pageNo));
    if (sheet) query.set("sheet", sheet);
    const path = selectedExtraction
      ? `extractions/${encodeURIComponent(selectedExtraction)}/segments`
      : `segments`;
    apiV1(
      `${root}/${encodeURIComponent(selected)}/versions/${encodeURIComponent(versionId)}/${path}?${query}`,
    )
      .then((value: SegmentPage) => {
        if (live) setSegments(value);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load segments.");
      });
    return () => {
      live = false;
    };
  }, [root, selected, versionId, pane, kind, pageNo, sheet, offset, detail, selectedExtraction]);

  useEffect(() => {
    if (!selected || !versionId || pane !== "text" || text) return;
    const active = detail?.versions.find((item) => item.id === versionId);
    if (!active || active.status !== "extracted") return;
    let live = true;
    setLoading(true);
    const path = selectedExtraction
      ? `extractions/${encodeURIComponent(selectedExtraction)}/text`
      : `text`;
    apiV1(`${root}/${encodeURIComponent(selected)}/versions/${encodeURIComponent(versionId)}/${path}`)
      .then((value: SourceText) => {
        if (live) setText(value);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load the extracted text.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [root, selected, versionId, pane, text, selectedExtraction]);

  const version: SourceVersionView | null =
    detail?.versions.find((v) => v.id === versionId) ||
    detail?.source.current ||
    null;
  const extraction = version?.extraction || null;
  const meta = extraction?.meta || {};
  const sheets: { name: string; state: string; rows: number; filled_cells: number }[] =
    Array.isArray(meta.sheets) ? meta.sheets : [];
  const pageCount = typeof meta.pages === "number" ? meta.pages : 0;

  async function send(file: File, versionOf?: string) {
    if (transfer.current) return;
    setError("");
    setNotice("");
    const ext = (file.name.split(".").pop() || "").toLowerCase().replace(/^markdown$/, "md");
    if (!EXTENSIONS.includes(ext)) {
      setError(`.${ext || "?"} is not supported. Use ${ACCEPT.replaceAll(",", ", ")}.`);
      return;
    }
    if (file.size > (listing?.limits?.upload_bytes ?? 10 * 1024 * 1024)) {
      setError(`That file is ${bytes(file.size)}; the limit is 10 MiB.`);
      return;
    }
    const controller = new AbortController();
    transfer.current = controller;
    setUploading(true);
    setUploadStage("Uploading");
    setProgress(0);
    try {
      const body = await apiUpload(
        root,
        file,
        versionOf ? { version_of: versionOf } : distinct ? {distinct:"true"} : {},
        (percent) => {
          setProgress(percent);
          if (percent === 100) setUploadStage("Processing on server");
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      let statusNote = body.reused
        ? body.message || "This document is already in the source library."
        : body.version?.status === "extracted"
          ? `${file.name} uploaded. Text extraction finished.`
          : `${file.name} uploaded. Check the document’s extraction status for details.`;
      if (!body.reused && ["pdf", "docx", "xlsx"].includes(ext) && body.version?.status === "uploaded") {
        try {
          setUploadStage("Extracting text in browser");
          const extracted = await extractInWorker(file, ext, controller.signal);
          const result = await apiV1(
            `${root}/${encodeURIComponent(body.source.id)}/versions/${encodeURIComponent(body.version.id)}/extraction`,
            "POST",
            extracted,
            controller.signal,
          );
          statusNote = ["ok", "warning"].includes(result.extraction?.status)
            ? `${file.name} uploaded. Browser-extracted text is available.`
            : `${file.name} uploaded. Browser extraction completed without usable text.`;
        } catch (extErr) {
          statusNote = `${file.name} uploaded; browser extraction could not parse text (${extErr instanceof Error ? extErr.message : "error"}).`;
        }
      }
      if (controller.signal.aborted) return;
      setNotice(statusNote);
      await load();
      setSelected(body.source.id);
      setVersionId(body.version.id);
      setPageNo(null);
      setSheet("");
      setOffset(0);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      transfer.current = null;
      setUploading(false);
      setProgress(null);
    }
  }

  async function retry() {
    if (!version) return;
    setError("");
    setNotice("");
    try {
      await apiV1(
        `${root}/${encodeURIComponent(selected)}/versions/${encodeURIComponent(version.id)}/retry`,
        "POST",
        {},
      );
      const fresh: SourceDetail = await apiV1(`${root}/${encodeURIComponent(selected)}`);
      setDetail(fresh);
      setText(null);
      setSegments(null);
      setNotice("Extraction re-run finished. Status reflects the latest attempt.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed.");
    }
  }

  async function remove() {
    if (!detail) return;
    const count = detail.source.version_count;
    if (
      !await confirmAction(
        "Remove document?",
        `Remove "${detail.source.label}" and its ${count} version${count === 1 ? "" : "s"} from this project?\n\nThe document is kept on disk so citations that already exist still resolve.`,
        "Remove document",
      )
    )
      return;
    setError("");
    try {
      const body = await apiV1(
        `${root}/${encodeURIComponent(detail.source.id)}/remove`,
        "POST",
        { revision: project.revision },
      );
      setNotice(body.note || "Source removed.");
      setSelected("");
      setDetail(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the source.");
    }
  }

  async function verify(segment: SourceSegment) {
    if (!version) return;
    setChecking(segment.id);
    setVerified(null);
    try {
      const body = await apiV1(
        `${root}/${encodeURIComponent(selected)}/evidence`,
        "POST",
        { version_id: version.id, quote: quoteOf(segment), segment_id: segment.id },
      );
      setVerified(body.evidence);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not verify the citation.");
    } finally {
      setChecking("");
    }
  }

  const shown = segments?.segments || [];
  const total = segments?.total ?? 0;

  return (
    <section className={"src" + (version && detail?.source.id === selected ? " is-inspecting" : "")}>
      <div className="src-head">
        <div>
          <p className="sub">
            Review uploaded originals, extraction status, document versions and quotations.
          </p>
        </div>
        <button className="src-refresh" onClick={() => void load()} aria-label="Refresh sources">
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <p className="src-notice" role="status" aria-live="polite">
        {uploading && progress !== null
          ? `Uploading… ${progress}%`
          : uploading
            ? "Uploading…"
            : notice}
      </p>

      <div
        className={"src-drop" + (drag ? " over" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void send(file);
        }}
      >
        <UploadCloud size={26} aria-hidden="true" />
        <div>
          <strong>Drop a brief here, or choose a file</strong>
          <p>
            {EXTENSIONS.map((ext) => `.${ext}`).join(" · ")} — up to 10 MiB. The file is stored before its text is ready to review.
          </p>
        </div>
        <label className="toggle"><input type="checkbox" checked={distinct} onChange={e=>setDistinct(e.target.checked)}/> Create a separate source for identical content</label>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          className="src-file"
          aria-label="Choose a document to upload"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void send(file);
            e.target.value = "";
          }}
        />
        <button
          className="primary"
          disabled={uploading}
          onClick={() => fileInput.current?.click()}
        >
          {uploading ? `${uploadStage}…` : "Choose file"}
        </button>
        {uploading && uploadStage === "Uploading" && progress !== null && (
          <progress className="src-progress" value={progress} max={100} aria-label="Upload progress" />
        )}
      </div>

      <details className="src-original">
        <summary>
          <FileText size={15} /> Original request text · not a versioned file
        </summary>
        <p className="sub">
          This is the text typed when the project was created. It is what existing requirements
          and evidence already cite; it has no checksum or version history, and uploads do not
          modify it.
        </p>
        <pre className="src-original-body">{project.source}</pre>
      </details>

      {!listing ? (
        <p role="status">Loading the source library…</p>
      ) : listing.sources.length === 0 ? (
        <Empty>
          No documents yet. This project still uses its original request text. Upload a brief,
          specification, plan or spreadsheet to attach the source it came from.
        </Empty>
      ) : (
        <div className="tablewrap src-index" tabIndex={0} role="region" aria-label="Uploaded documents">
          <table>
            <caption>
              {listing.total} document{listing.total === 1 ? "" : "s"} in this project
            </caption>
            <thead>
              <tr>
                <th scope="col">Document</th>
                <th scope="col">Format</th>
                <th scope="col">Size</th>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col">Extraction</th>
                <th scope="col">Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {listing.sources.map((source) => {
                const current = source.current;
                return (
                  <tr
                    key={source.id}
                    className={source.id === selected ? "selected" : ""}

                  >
                    <td>
                      <button
                        id={"source-" + source.id}
                        className="src-link"
                        aria-current={source.id === selected ? "true" : undefined}
                        onClick={() => {
                          setSelected(source.id);
                          setOffset(0);
                        }}
                      >
                        {source.label}
                      </button>
                    </td>
                    <td>{(current?.ext || "").toUpperCase()}</td>
                    <td>{current ? bytes(current.size) : "—"}</td>
                    <td>v{current?.version ?? source.version_count}</td>
                    <td>
                      <Badge>{current?.status || "unknown"}</Badge>
                    </td>
                    <td>
                      {current?.extraction ? (
                        <>
                          <Badge>{current.extraction.status}</Badge>{" "}
                          {Number(current.extraction.char_count ?? 0).toLocaleString()} chars
                        </>
                      ) : current?.error ? (
                        <span className="src-bad">{current.error.code}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{current ? when(current.uploaded) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {detail?.source.id === selected && version && (
        <div className="src-detail">
          <button type="button" className="src-back" onClick={() => {
            const previous = selected;
            setSelected("");
            requestAnimationFrame(() => document.getElementById("source-" + previous)?.focus());
          }}>Back to documents</button>
          <div className="src-detail-head">
            <div>
              <h3>
                {detail.source.label}{" "}
                <small>
                  v{version.version} of {detail.source.version_count}
                </small>
              </h3>
              <p className="sub">
                {version.filename} · {(version.ext || "").toUpperCase()} ·{" "}
                {version.mime} · {bytes(version.size)} · uploaded {when(version.uploaded)}
              </p>
              <p className="src-hash">
                SHA-256 <code>{version.sha256.slice(0, 16)}…</code>
              </p>
            </div>
            <div className="src-actions">
              <button onClick={() => void retry()}>
                <RefreshCw size={14} /> Re-run extraction
              </button>
              <button className="src-danger" onClick={() => void remove()}>
                <Trash2 size={14} /> Remove source
              </button>
            </div>
          </div>

          {version.error && (
            <p className="alert" role="alert">
              <strong>{version.error.code}</strong> — {version.error.message}
            </p>
          )}

          {extraction && extraction.warnings.length > 0 && (
            <div className="src-warnings">
              <h4>
                <AlertTriangle size={15} /> Extraction warnings ({extraction.warnings.length})
              </h4>
              <ul>
                {extraction.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="src-columns">
            <div>
              <h4>Versions</h4>
              {detail.versions.length>1&&<details><summary>Changes between latest versions</summary><button onClick={async()=>{try{const data=await apiV1(root.replace(/\/sources$/,'')+'/studio/drift/'+selected);setDrift({source:selected,changes:data.changes||[]})}catch(e){setDrift({source:selected,changes:[String(e)]})}}}>Compare latest versions</button>{drift?.source===selected&&<pre>{drift.changes.join('\n')||'No extracted text changes'}</pre>}</details>}
              <table>
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">File</th>
                    <th scope="col">Status</th>
                    <th scope="col">Uploaded</th>
                    <th scope="col">View</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.versions.map((item) => (
                    <tr key={item.id} className={item.id === version.id ? "selected" : ""}>
                      <td>
                        v{item.version}
                        {item.id === detail.source.current_version_id ? " · current" : ""}
                      </td>
                      <td>{item.filename}</td>
                      <td>
                        <Badge>{item.status}</Badge>
                      </td>
                      <td>{when(item.uploaded)}</td>
                      <td>
                        <button className="src-link" onClick={() => setVersionId(item.id)}>
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4>Processing trail</h4>
              <ul className="src-events">
                {detail.events.slice(0, 8).map((event) => (
                  <li key={event.id}>
                    <strong>{event.label}</strong>
                    <span>{when(event.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {extractions.length > 0 && (
            <div className="src-extraction-history">
              <h4>
                <FileText size={15} /> Extraction history ({extractions.length} attempt{extractions.length === 1 ? "" : "s"})
              </h4>
              <p className="sub">
                Each attempt is immutable. Citations reference a specific extraction; retrying
                creates a new attempt without replacing the old one.
              </p>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Attempt</th>
                    <th scope="col">Parser</th>
                    <th scope="col">Status</th>
                    <th scope="col">Chars</th>
                    <th scope="col">Preferred</th>
                    <th scope="col">Created</th>
                    <th scope="col">View</th>
                  </tr>
                </thead>
                <tbody>
                  {extractions.map((item) => {
                    const isPreferred = item.id === preferredExtractionId;
                    const isViewing = item.id === selectedExtraction;
                    const usable = item.status === "ok" || item.status === "warning";
                    return (
                      <tr
                        key={item.id}
                        className={isViewing ? "selected" : ""}
                        onClick={() => setSelectedExtraction(isViewing ? null : item.id)}
                      >
                        <td>
                          {item.id.slice(0, 8)}…
                        </td>
                        <td>
                          {item.extractor} v{item.extractor_version}
                        </td>
                        <td>
                          <Badge>{item.status}</Badge>
                        </td>
                        <td>{Number(item.char_count ?? 0).toLocaleString()}</td>
                        <td>
                          {usable ? (
                            <span>
                              {isPreferred && <CheckCircle2 size={13} />}{" "}
                              {isPreferred ? "Preferred usable" : usable ? "Usable" : ""}
                            </span>
                          ) : (
                            <span className="src-bad">Not usable</span>
                          )}
                        </td>
                        <td>{when(item.created)}</td>
                        <td>
                          <button className="src-ghost" onClick={(e) => {
                            e.stopPropagation();
                            setSelectedExtraction(isViewing ? null : item.id);
                          }}>
                            {isViewing ? "Hide" : "View historical"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {selectedExtraction && (
                <div className="src-historical-notice" role="status">
                  <AlertTriangle size={13} /> Viewing historical extraction {selectedExtraction.slice(0, 8)}…
                  <button onClick={() => setSelectedExtraction(null)}>Return to current</button>
                </div>
              )}
            </div>
          )}

          {version.status !== "extracted" ? (
            <div className="src-failed">
              <h4>
                <AlertTriangle size={15} /> Extraction did not complete
              </h4>
              <p>
                {version.error?.message ||
                  "This version has no usable extraction, so there is nothing to cite."}
              </p>
              <button onClick={() => void retry()}>
                <RefreshCw size={14} /> Re-run extraction
              </button>
            </div>
          ) : (
          <div className="src-preview">
            <div className="src-tabs" role="tablist" aria-label="Extraction preview">
              <button
                role="tab"
                aria-selected={pane === "segments"}
                className={pane === "segments" ? "active" : ""}
                onClick={() => setPane("segments")}
              >
                Segments ({segments ? segments.all_total.toLocaleString() : "…"})
              </button>
              <button
                role="tab"
                aria-selected={pane === "text"}
                className={pane === "text" ? "active" : ""}
                onClick={() => setPane("text")}
              >
                Full text
              </button>
            </div>

            {pane === "segments" ? (
              <>
                <div className="src-filters">
                  {pageCount > 1 && (
                    <label className="src-field">
                      <span>Page</span>
                      <select
                        value={pageNo ?? ""}
                        onChange={(e) => {
                          setPageNo(e.target.value ? Number(e.target.value) : null);
                          setOffset(0);
                        }}
                      >
                        <option value="">All pages</option>
                        {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            Page {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {sheets.length > 1 && (
                    <label className="src-field">
                      <span>Sheet</span>
                      <select
                        value={sheet}
                        onChange={(e) => {
                          setSheet(e.target.value);
                          setOffset(0);
                        }}
                      >
                        <option value="">All sheets</option>
                        {sheets.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name}
                            {s.state !== "visible" ? " (hidden)" : ""} · {s.filled_cells}{" "}
                            cell{s.filled_cells === 1 ? "" : "s"}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {segments && segments.kinds.length > 1 && (
                    <label className="src-field">
                      <span>Unit</span>
                      <select
                        value={kind}
                        onChange={(e) => {
                          setKind(e.target.value);
                          setOffset(0);
                        }}
                      >
                        <option value="">All units</option>
                        {segments.kinds.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className="src-count">
                    {total.toLocaleString()} unit{total === 1 ? "" : "s"}
                    {segments && segments.all_total !== total
                      ? ` of ${segments.all_total.toLocaleString()}`
                      : ""}
                  </span>
                </div>

                {extraction?.status === "empty" ? (
                  <Empty>
                    No text was extracted from this version. A scanned PDF has no text layer;
                    OCR is not available in this phase. The original file is stored unchanged.
                  </Empty>
                ) : shown.length === 0 ? (
                  <Empty>No segments match this filter.</Empty>
                ) : (
                  <ol className="src-segments">
                    {shown.map((segment) => (
                      <li key={segment.id}>
                        <div className="src-locator">
                          <span>{locatorLabel(segment)}</span>
                          <span className="src-offsets">
                            {segment.start}–{segment.end}
                          </span>
                          <button
                            className="src-ghost"
                            title="Copy a citation for this unit"
                            onClick={() =>
                              void navigator.clipboard?.writeText(
                                `${detail.source.label} v${version.version} · ${locatorLabel(segment)}\n"${segment.text}"`,
                              )
                            }
                          >
                            <CopyIcon size={13} /> Copy
                          </button>
                          <button
                            className="src-ghost"
                            disabled={checking === segment.id}
                            onClick={() => void verify(segment)}
                          >
                            <ShieldCheck size={13} />{" "}
                            {checking === segment.id ? "Checking…" : "Verify citation"}
                          </button>
                        </div>
                        <p className="src-quote">{segment.text}</p>
                        {verified && verified.segment === segment.id && (
                          <div className="src-ok" role="status">
                            <CheckCircle2 size={14} /> Verified against{" "}
                            {detail.source.label} v{version.version} · {locatorLabel(segment)} ·
                            offsets {verified.start}–{verified.end}
                            {verified.occurrences > 1
                              ? ` · appears ${verified.occurrences}× (first used)`
                              : ""}
                            <label>Link verified citation to requirement<select value={linkedRequirement} onChange={e=>linkRequirement(e.target.value)}><option value="">Choose a requirement</option>{project.allRows.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
                            <button disabled={!linkedRequirement} onClick={async()=>{try{await apiV1(root.replace(/\/sources$/,'')+'/studio/citations','POST',{...verified,requirement:linkedRequirement});setNotice('Citation linked to requirement.');linkRequirement('')}catch(e){setError(String(e))}}}>Save citation link</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                )}

                {total > 50 && (
                  <div className="src-pager">
                    <button
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - 50))}
                    >
                      Previous 50
                    </button>
                    <span>
                      {offset + 1}–{Math.min(offset + 50, total)} of {total}
                    </span>
                    <button
                      disabled={offset + 50 >= total}
                      onClick={() => setOffset(offset + 50)}
                    >
                      Next 50
                    </button>
                  </div>
                )}
              </>
            ) : loading ? (
              <p role="status">Loading extracted text…</p>
            ) : text ? (
              <>
                <p className="src-count">
                  {Number(text.char_count ?? 0).toLocaleString()} characters · offsets are Unicode code
                  points
                </p>
                <pre className="src-text">{text.text}</pre>
              </>
            ) : (
              <Empty>Extracted text is not available for this version.</Empty>
            )}
          </div>
          )}
        </div>
      )}

      {!selected && listing && listing.sources.length > 0 && (
        <p className="src-hint">
          <FolderOpen size={14} /> Select a document to inspect its extraction and version
          history.
        </p>
      )}

      {listing && (
        <details className="src-formats">
          <summary>
            <FileSpreadsheet size={15} /> Supported formats and limits
          </summary>
          <ul>
            {listing.formats.map((format) => (
              <li key={format.ext}>
                <strong>.{format.ext}</strong> — {format.family} extractor v{format.version}
              </li>
            ))}
          </ul>
          <p className="sub">
            Limits: {sourceLimits(listing.limits)}.
          </p>
        </details>
      )}
    </section>
  );
}
