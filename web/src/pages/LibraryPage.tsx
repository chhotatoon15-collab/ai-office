import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

type Asset = {
  id: string;
  assetType: string;
  title: string;
  description: string;
  mimeType: string;
  sizeBytes: number;
  originalFilename: string;
  version: number;
  parentAssetId: string | null;
  downloadUrl: string;
  createdAt: string;
};

const ASSET_TYPES = [
  "all", "original_video", "edited_video", "thumbnail", "image",
  "script", "caption", "seo_metadata", "subtitle", "export",
];

export function LibraryPage() {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [filterType, setFilterType] = useState("all");
  const [query, setQuery] = useState("");
  const [uploadType, setUploadType] = useState("script");
  const [uploadTitle, setUploadTitle] = useState("");
  const [textContent, setTextContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterType !== "all") qs.set("type", filterType);
      if (query.trim()) qs.set("q", query.trim());
      setAssets(await api<Asset[]>(`/api/assets?${qs.toString()}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load content library.");
    }
  }, [filterType, query]);

  useEffect(() => { void load(); }, [load]);

  async function handleFileUpload(file: File) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/assets/upload-binary", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "X-Filename": file.name,
          "X-Title": uploadTitle.trim() || file.name,
          "X-Asset-Type": uploadType,
        },
        body: file,
      });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Upload failed.");
      setUploadTitle("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveTextAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!textContent.trim()) return;
    setBusy(true);
    setError("");
    try {
      const ext = uploadType === "subtitle" ? ".vtt" : ".txt";
      await api("/api/assets/upload-json", {
        method: "POST",
        body: JSON.stringify({
          filename: `${(uploadTitle || uploadType).replace(/\s+/g, "_").toLowerCase()}${ext}`,
          title: uploadTitle.trim() || `Saved ${uploadType}`,
          assetType: uploadType,
          text: textContent,
        }),
      });
      setUploadTitle("");
      setTextContent("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save text asset.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAsset(id: string) {
    setError("");
    try {
      await api(`/api/assets/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete asset.");
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">SHARED CONTENT WORKSPACE</div>
          <h1>Content Library</h1>
          <p>Central storage for original &amp; edited videos, thumbnails, scripts, captions, SEO metadata, subtitles, and exports with magic-byte validation.</p>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}

      <div className="studio-grid" style={{ marginBottom: 14 }}>
        <section className="panel studio-card">
          <h3>Upload media file</h3>
          <div className="field-grid">
            <div className="form-two-col">
              <label>Asset type
                <select className="studio-select" value={uploadType} onChange={(e) => setUploadType(e.target.value)}>
                  <option value="original_video">Original video</option>
                  <option value="edited_video">Edited video</option>
                  <option value="thumbnail">Thumbnail</option>
                  <option value="image">Image / frame</option>
                  <option value="script">Script</option>
                  <option value="caption">Caption</option>
                  <option value="subtitle">Subtitle (.vtt/.srt)</option>
                  <option value="seo_metadata">SEO metadata</option>
                </select>
              </label>
              <label>Title
                <input className="studio-input" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="Optional title" />
              </label>
            </div>
            <input
              type="file"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
              }}
            />
            <small style={{ fontSize: 9, color: "#7f92ac" }}>Validated server-side by extension, size limit, and magic bytes. Original videos linked to Video Studio are protected from deletion.</small>
          </div>
        </section>

        <section className="panel studio-card">
          <h3>Save script / caption / subtitle text</h3>
          <form className="field-grid" onSubmit={(e) => void saveTextAsset(e)}>
            <textarea className="studio-textarea" placeholder="Paste script, caption, SEO notes, or WebVTT subtitles…" value={textContent} onChange={(e) => setTextContent(e.target.value)} />
            <button className="button button-primary" disabled={busy || !textContent.trim()}>Save to library</button>
          </form>
        </section>
      </div>

      <section className="panel studio-card">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
          <div className="studio-tabs" style={{ marginBottom: 0 }}>
            {ASSET_TYPES.map((t) => (
              <button key={t} className={`studio-tab ${filterType === t ? "active" : ""}`} onClick={() => setFilterType(t)}>
                {t.replace("_", " ")}
              </button>
            ))}
          </div>
          <input className="studio-input" style={{ width: 220 }} placeholder="Search library…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>

        {assets.length === 0 ? (
          <p style={{ fontSize: 11, color: "#7f92ac", margin: 0 }}>No matching assets in the workspace yet.</p>
        ) : (
          <div className="asset-grid">
            {assets.map((a) => (
              <article key={a.id} className="asset-card">
                <div className="asset-preview">
                  {a.mimeType.startsWith("image/") ? (
                    <img src={a.downloadUrl} alt={a.title} loading="lazy" />
                  ) : a.mimeType.startsWith("video/") ? (
                    <video src={a.downloadUrl} controls preload="metadata" />
                  ) : (
                    <span>{a.assetType.replace("_", " ").toUpperCase()}</span>
                  )}
                </div>
                <div className="asset-body">
                  <strong style={{ fontSize: 11 }}>{a.title}</strong>
                  <div className="badge-row">
                    <span className="chip chip-info">{a.assetType.replace("_", " ")}</span>
                    <span className="chip">v{a.version}</span>
                    <span className="chip">{(a.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <a className="text-button" href={a.downloadUrl} target="_blank" rel="noreferrer">Open / download</a>
                    <button type="button" className="text-button text-danger" onClick={() => void deleteAsset(a.id)}>Delete</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
