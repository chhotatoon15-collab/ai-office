import React, { useEffect, useState } from "react";
import { api } from "../api.js";

type Metric = {
  key: string;
  label: string;
  unit: string;
  value: number | null;
  availability: string;
  sourceNote: string;
  byPlatform: Array<{ platform: string; value: number; fetchedAt: string }>;
};

type AnalyticsOverview = {
  connectedAccounts: number;
  metrics: Metric[];
  publishingPerformance: { total: number; published: number; scheduled: number; failed: number; drafts: number };
  dataIntegrityNotice: string;
};

export function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<AnalyticsOverview>("/api/analytics/overview")
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load analytics."));
  }, []);

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">VIVAAN · ANALYTICS FOUNDATION</div>
          <h1>Analytics Overview</h1>
          <p>Real platform API metrics only. Unavailable metrics are explicitly labeled — never fabricated or zero-filled.</p>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}</div>}
      {data && (
        <>
          <div className="honest-banner" style={{ marginBottom: 14 }}>
            {data.dataIntegrityNotice} Connected accounts: <strong>{data.connectedAccounts}</strong>.
          </div>

          <div className="analytics-grid" style={{ marginBottom: 14 }}>
            {data.metrics.map((m) => (
              <article key={m.key} className="metric-box">
                <span style={{ fontSize: 10, color: "#8da2bc" }}>{m.label}</span>
                {m.value === null ? (
                  <strong className="unavailable-val">Unavailable</strong>
                ) : (
                  <strong>{m.value.toLocaleString()}</strong>
                )}
                <small>{m.sourceNote}</small>
              </article>
            ))}
          </div>

          <section className="panel studio-card">
            <h3>Publishing Performance (Workspace DB Records)</h3>
            <div className="analytics-grid">
              <div className="metric-box"><span>Total jobs</span><strong>{data.publishingPerformance.total}</strong></div>
              <div className="metric-box"><span>Published</span><strong>{data.publishingPerformance.published}</strong></div>
              <div className="metric-box"><span>Scheduled</span><strong>{data.publishingPerformance.scheduled}</strong></div>
              <div className="metric-box"><span>Failed / Drafts</span><strong>{data.publishingPerformance.failed} / {data.publishingPerformance.drafts}</strong></div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
