import { useState, useEffect, useRef } from "react";

const LINES = ["Line A", "Line B", "Line C", "Line D"];
const DEFECT_TYPES = ["Surface Crack", "Dimensional Error", "Weld Defect", "Paint Flaw", "Assembly Misalign", "Material Void", "Color Anomaly"];
const SEVERITY = ["Critical", "Major", "Minor"];

function generateDefect(id) {
  const now = new Date();
  return {
    id,
    line: LINES[Math.floor(Math.random() * LINES.length)],
    type: DEFECT_TYPES[Math.floor(Math.random() * DEFECT_TYPES.length)],
    severity: SEVERITY[Math.floor(Math.random() * SEVERITY.length)],
    timestamp: now,
    unit: `UNIT-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    station: `ST-${String(Math.floor(Math.random() * 12) + 1).padStart(2, "0")}`,
    resolved: false,
    source: "sensor",
  };
}

function generateInitialStats() {
  return {
    totalInspected: 4821,
    defectsToday: 37,
    passRate: 99.2,
    criticalOpen: 3,
    lineStats: {
      "Line A": { inspected: 1240, defects: 8, oee: 94.2 },
      "Line B": { inspected: 1180, defects: 14, oee: 88.7 },
      "Line C": { inspected: 1302, defects: 9, oee: 96.1 },
      "Line D": { inspected: 1099, defects: 6, oee: 97.4 },
    },
  };
}

export default function QCTracker() {
  const [defects, setDefects] = useState(() => {
    const initial = [];
    for (let i = 1; i <= 12; i++) {
      const d = generateDefect(i);
      d.timestamp = new Date(Date.now() - Math.random() * 3600000);
      if (Math.random() > 0.4) d.resolved = true;
      initial.push(d);
    }
    return initial.sort((a, b) => b.timestamp - a.timestamp);
  });
  const [stats, setStats] = useState(generateInitialStats);
  const [alerts, setAlerts] = useState([]);
  const [idCounter, setIdCounter] = useState(13);
  const [selectedLine, setSelectedLine] = useState("All");
  const [filterSeverity, setFilterSeverity] = useState("All");
  const [live, setLive] = useState(true);
  const [cvStats, setCvStats] = useState({ defects: [], contour_count: 0, edge_count: 0, anomaly_detected: false });
  const [cvActive, setCvActive] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const alertIdRef = useRef(100);

  // Check backend health
  useEffect(() => {
    if (!cvActive) return;
    fetch("http://localhost:8000/health")
      .then(r => r.json())
      .then(() => setBackendOnline(true))
      .catch(() => setBackendOnline(false));
  }, [cvActive]);

  // Sensor simulation loop
  useEffect(() => {
    if (!live) return;
    const interval = setInterval(() => {
      const newDefect = generateDefect(idCounter);
      setIdCounter(c => c + 1);
      setDefects(prev => [newDefect, ...prev].slice(0, 50));
      setStats(prev => ({
        ...prev,
        totalInspected: prev.totalInspected + Math.floor(Math.random() * 4) + 1,
        defectsToday: prev.defectsToday + 1,
        criticalOpen: newDefect.severity === "Critical" ? prev.criticalOpen + 1 : prev.criticalOpen,
        passRate: Math.max(96, Math.min(99.9, prev.passRate + (Math.random() - 0.55) * 0.1)),
        lineStats: {
          ...prev.lineStats,
          [newDefect.line]: {
            ...prev.lineStats[newDefect.line],
            defects: prev.lineStats[newDefect.line].defects + 1,
            inspected: prev.lineStats[newDefect.line].inspected + Math.floor(Math.random() * 3) + 1,
          },
        },
      }));
      if (newDefect.severity === "Critical" || newDefect.severity === "Major") {
        const aid = alertIdRef.current++;
        setAlerts(prev => [{
          id: aid,
          msg: `${newDefect.severity} defect on ${newDefect.line}: ${newDefect.type} @ ${newDefect.station}`,
          severity: newDefect.severity,
          time: new Date(),
        }, ...prev].slice(0, 5));
      }
    }, 3500);
    return () => clearInterval(interval);
  }, [live, idCounter]);

  // CV polling loop
  useEffect(() => {
    if (!cvActive || !backendOnline) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("http://localhost:8000/stats");
        const data = await res.json();
        setCvStats(data);
        if (data.defects?.length > 0) {
          const d = data.defects[0];
          const cvDefect = {
            id: Date.now(),
            line: selectedLine === "All" ? "Line A" : selectedLine,
            type: data.anomaly_detected ? "Color Anomaly" : "Surface Crack",
            severity: d.severity,
            timestamp: new Date(),
            unit: `CV-${String(Math.floor(Math.random() * 9000) + 1000)}`,
            station: "ST-CV",
            resolved: false,
            source: "cv",
          };
          setDefects(prev => [cvDefect, ...prev].slice(0, 50));
          setStats(prev => ({ ...prev, defectsToday: prev.defectsToday + 1 }));
          if (d.severity === "Critical" || d.severity === "Major") {
            const aid = alertIdRef.current++;
            setAlerts(prev => [{
              id: aid,
              msg: `[CV] ${d.severity} defect detected on camera — ${cvDefect.type}`,
              severity: d.severity,
              time: new Date(),
            }, ...prev].slice(0, 5));
          }
        }
      } catch (e) {
        setBackendOnline(false);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [cvActive, backendOnline, selectedLine]);

  const resolveDefect = (id) => {
    setDefects(prev => prev.map(d => d.id === id ? { ...d, resolved: true } : d));
    setStats(prev => ({ ...prev, criticalOpen: Math.max(0, prev.criticalOpen - 1) }));
  };

  const dismissAlert = (id) => setAlerts(prev => prev.filter(a => a.id !== id));

  const filtered = defects.filter(d => {
    const lineOk = selectedLine === "All" || d.line === selectedLine;
    const sevOk = filterSeverity === "All" || d.severity === filterSeverity;
    return lineOk && sevOk;
  });

  const unresolved = defects.filter(d => !d.resolved);
  const critCount = unresolved.filter(d => d.severity === "Critical").length;
  const majCount = unresolved.filter(d => d.severity === "Major").length;

  const fmtAgo = (d) => {
    const s = Math.floor((Date.now() - d) / 1000);
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    return `${Math.floor(s / 3600)}h ago`;
  };
  const fmtTime = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const sevColor = { Critical: "#ff3b30", Major: "#ff9500", Minor: "#34c759" };
  const sevBg = { Critical: "rgba(255,59,48,0.12)", Major: "rgba(255,149,0,0.12)", Minor: "rgba(52,199,89,0.12)" };

  return (
    <div style={{ minHeight: "100vh", background: "#0a0c10", color: "#e8eaf0", fontFamily: "'IBM Plex Mono', 'Courier New', monospace", overflowX: "hidden" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500;600&family=Bebas+Neue&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::-webkit-scrollbar { width: 4px; } ::-webkit-scrollbar-track { background: #111; } ::-webkit-scrollbar-thumb { background: #333; border-radius: 2px; }
        .badge { display: inline-block; padding: 2px 8px; border-radius: 3px; font-size: 10px; font-weight: 600; letter-spacing: 1px; text-transform: uppercase; }
        .card { background: #111520; border: 1px solid #1e2230; border-radius: 4px; }
        .stat-card { background: #0d1018; border: 1px solid #1a1f2e; border-radius: 4px; padding: 16px 20px; position: relative; overflow: hidden; }
        .stat-card::before { content:''; position:absolute; top:0; left:0; right:0; height:2px; }
        .stat-card.red::before { background:#ff3b30; } .stat-card.orange::before { background:#ff9500; } .stat-card.green::before { background:#34c759; } .stat-card.blue::before { background:#0a84ff; }
        .pulse-dot { width:8px; height:8px; border-radius:50%; background:#34c759; display:inline-block; animation:pulseDot 1.5s infinite; }
        @keyframes pulseDot { 0%,100%{opacity:1;transform:scale(1);} 50%{opacity:.4;transform:scale(0.7);} }
        .row-enter { animation: rowFade 0.5s ease; }
        @keyframes rowFade { from{opacity:0;background:rgba(255,149,0,0.08);} to{opacity:1;background:transparent;} }
        .alert-enter { animation: alertSlide 0.3s ease; }
        @keyframes alertSlide { from{opacity:0;transform:translateX(20px);} to{opacity:1;transform:none;} }
        .btn { background:none; border:1px solid #2a2f3e; color:#8892aa; padding:4px 12px; border-radius:3px; font-family:inherit; font-size:11px; cursor:pointer; letter-spacing:0.5px; transition:all 0.15s; }
        .btn:hover { border-color:#4a5568; color:#ccd6f6; }
        .btn.active { border-color:#0a84ff; color:#0a84ff; background:rgba(10,132,255,0.1); }
        .btn.danger { border-color:#ff3b30; color:#ff3b30; }
        .btn.danger:hover { background:rgba(255,59,48,0.1); }
        .btn.green-btn { border-color:#34c759; color:#34c759; }
        .btn.green-btn:hover { background:rgba(52,199,89,0.1); }
        .resolve-btn { background:none; border:1px solid #34c75940; color:#34c759; padding:2px 8px; border-radius:2px; font-family:inherit; font-size:10px; cursor:pointer; transition:all 0.15s; }
        .resolve-btn:hover { background:rgba(52,199,89,0.1); }
        .bar-fill { height:100%; border-radius:2px; transition:width 0.5s ease; }
        .live-indicator { animation:livePulse 2s infinite; }
        @keyframes livePulse { 0%,100%{opacity:1} 50%{opacity:.3} }
        .scan-line { position:fixed; top:0; left:0; right:0; height:1px; background:linear-gradient(90deg,transparent,#0a84ff44,transparent); animation:scanMove 8s linear infinite; pointer-events:none; z-index:9999; }
        @keyframes scanMove { 0%{top:0%} 100%{top:100%} }
        table { width:100%; border-collapse:collapse; }
        th { font-size:10px; color:#4a5568; font-weight:500; text-transform:uppercase; letter-spacing:1.5px; padding:10px 12px; text-align:left; border-bottom:1px solid #1a1f2e; }
        td { padding:10px 12px; font-size:12px; border-bottom:1px solid #0f1218; }
        tr:hover td { background:#0d1018; }
        .cv-pipeline-dot { width:6px; height:6px; border-radius:50%; transition: background 0.3s; }
        .camera-offline { display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:#2a2f3e; }
      `}</style>

      <div className="scan-line" />

      {/* ── Header ── */}
      <div style={{ borderBottom: "1px solid #1a1f2e", padding: "16px 32px", display: "flex", alignItems: "center", justifyContent: "space-between", background: "#080a0e" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <div style={{ width: "28px", height: "28px", background: "linear-gradient(135deg,#0a84ff,#0055cc)", borderRadius: "4px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "14px" }}>⬡</div>
          <div>
            <div style={{ fontFamily: "'Bebas Neue',sans-serif", fontSize: "20px", letterSpacing: "3px", color: "#e8eaf0" }}>NEXUS QC MONITOR</div>
            <div style={{ fontSize: "9px", color: "#4a5568", letterSpacing: "2px" }}>QUALITY CONTROL & DEFECT TRACKING SYSTEM</div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          {critCount > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", background: "rgba(255,59,48,0.1)", border: "1px solid rgba(255,59,48,0.3)", padding: "4px 12px", borderRadius: "3px" }}>
              <span style={{ fontSize: "10px", color: "#ff3b30", letterSpacing: "1px" }}>⚠ {critCount} CRITICAL OPEN</span>
            </div>
          )}
          {cvActive && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", background: "rgba(10,132,255,0.08)", border: "1px solid rgba(10,132,255,0.25)", padding: "4px 12px", borderRadius: "3px" }}>
              <span style={{ fontSize: "10px", color: "#0a84ff", letterSpacing: "1px" }}>◉ CV ACTIVE — {backendOnline ? "CONNECTED" : "NO BACKEND"}</span>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span className={live ? "pulse-dot" : ""} style={{ width: "8px", height: "8px", borderRadius: "50%", background: live ? "#34c759" : "#4a5568", display: "inline-block" }} />
            <span style={{ fontSize: "10px", color: live ? "#34c759" : "#4a5568", letterSpacing: "1px" }}>{live ? "LIVE" : "PAUSED"}</span>
          </div>
          <button className={`btn ${live ? "active" : ""}`} onClick={() => setLive(l => !l)}>{live ? "⏸ PAUSE" : "▶ RESUME"}</button>
          <div style={{ fontSize: "11px", color: "#4a5568" }}>{new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</div>
        </div>
      </div>

      <div style={{ padding: "24px 32px", maxWidth: "1400px", margin: "0 auto" }}>

        {/* ── Alerts ── */}
        {alerts.length > 0 && (
          <div style={{ marginBottom: "20px", display: "flex", flexDirection: "column", gap: "6px" }}>
            {alerts.map(a => (
              <div key={a.id} className="alert-enter" style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                background: a.severity === "Critical" ? "rgba(255,59,48,0.08)" : "rgba(255,149,0,0.08)",
                border: `1px solid ${a.severity === "Critical" ? "rgba(255,59,48,0.3)" : "rgba(255,149,0,0.3)"}`,
                borderLeft: `3px solid ${a.severity === "Critical" ? "#ff3b30" : "#ff9500"}`,
                padding: "8px 16px", borderRadius: "3px",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <span style={{ fontSize: "14px" }}>{a.severity === "Critical" ? "🔴" : "🟠"}</span>
                  <span style={{ fontSize: "11px", color: a.severity === "Critical" ? "#ff3b30" : "#ff9500", fontWeight: 600, letterSpacing: "0.5px" }}>[{a.severity.toUpperCase()}]</span>
                  <span style={{ fontSize: "11px", color: "#8892aa" }}>{a.msg}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <span style={{ fontSize: "10px", color: "#4a5568" }}>{fmtTime(a.time)}</span>
                  <button className="btn" onClick={() => dismissAlert(a.id)} style={{ padding: "2px 8px", fontSize: "10px" }}>✕</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── KPI Cards ── */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: "12px", marginBottom: "24px" }}>
          <div className="stat-card blue">
            <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "8px" }}>UNITS INSPECTED TODAY</div>
            <div style={{ fontFamily: "'Bebas Neue'", fontSize: "38px", letterSpacing: "2px", color: "#0a84ff" }}>{stats.totalInspected.toLocaleString()}</div>
            <div style={{ fontSize: "10px", color: "#4a5568", marginTop: "4px" }}>Sensor + CV combined</div>
          </div>
          <div className="stat-card orange">
            <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "8px" }}>DEFECTS TODAY</div>
            <div style={{ fontFamily: "'Bebas Neue'", fontSize: "38px", letterSpacing: "2px", color: "#ff9500" }}>{stats.defectsToday}</div>
            <div style={{ fontSize: "10px", color: "#4a5568", marginTop: "4px" }}>{majCount} major · {unresolved.filter(d => d.severity === "Minor").length} minor open</div>
          </div>
          <div className="stat-card green">
            <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "8px" }}>PASS RATE</div>
            <div style={{ fontFamily: "'Bebas Neue'", fontSize: "38px", letterSpacing: "2px", color: "#34c759" }}>{stats.passRate.toFixed(1)}%</div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "6px" }}>
              <div style={{ flex: 1, height: "3px", background: "#1a1f2e", borderRadius: "2px" }}>
                <div className="bar-fill" style={{ width: `${stats.passRate}%`, background: "linear-gradient(90deg,#34c759,#30d158)" }} />
              </div>
              <span style={{ fontSize: "9px", color: "#34c759" }}>TARGET: 98.5%</span>
            </div>
          </div>
          <div className="stat-card red">
            <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "8px" }}>CRITICAL OPEN</div>
            <div style={{ fontFamily: "'Bebas Neue'", fontSize: "38px", letterSpacing: "2px", color: critCount > 0 ? "#ff3b30" : "#34c759" }}>{critCount}</div>
            <div style={{ fontSize: "10px", color: critCount > 0 ? "#ff3b30" : "#34c759", marginTop: "4px" }}>
              {critCount > 0 ? "⚠ IMMEDIATE ACTION REQUIRED" : "✓ ALL CLEAR"}
            </div>
          </div>
        </div>

        {/* ── Line Stats + Defect Feed ── */}
        <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: "16px", marginBottom: "16px" }}>

          {/* Line Performance */}
          <div className="card" style={{ padding: "20px" }}>
            <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "2px", marginBottom: "16px" }}>PRODUCTION LINES</div>
            {LINES.map(line => {
              const ls = stats.lineStats[line];
              const defectRate = ((ls.defects / ls.inspected) * 100).toFixed(2);
              const hasIssue = ls.defects > 10;
              return (
                <div key={line} style={{
                  marginBottom: "14px", padding: "12px", borderRadius: "3px",
                  background: selectedLine === line ? "rgba(10,132,255,0.06)" : "#0d1018",
                  border: `1px solid ${selectedLine === line ? "rgba(10,132,255,0.2)" : "#1a1f2e"}`,
                  cursor: "pointer", transition: "all 0.15s",
                }} onClick={() => setSelectedLine(selectedLine === line ? "All" : line)}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                    <span style={{ fontSize: "12px", fontWeight: 600, color: "#ccd6f6" }}>{line}</span>
                    <span style={{ fontSize: "10px", color: hasIssue ? "#ff9500" : "#34c759" }}>{hasIssue ? "⚠ HIGH" : "● OK"}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                    <span style={{ fontSize: "10px", color: "#4a5568" }}>OEE</span>
                    <span style={{ fontSize: "10px", color: "#8892aa" }}>{ls.oee}%</span>
                  </div>
                  <div style={{ height: "3px", background: "#1a1f2e", borderRadius: "2px", marginBottom: "6px" }}>
                    <div className="bar-fill" style={{ width: `${ls.oee}%`, background: ls.oee > 93 ? "#34c759" : ls.oee > 88 ? "#ff9500" : "#ff3b30" }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ fontSize: "10px", color: "#4a5568" }}>{ls.inspected.toLocaleString()} insp · {ls.defects} defects</span>
                    <span style={{ fontSize: "10px", color: hasIssue ? "#ff9500" : "#4a5568" }}>{defectRate}% DFR</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Defect Feed */}
          <div className="card" style={{ overflow: "hidden" }}>
            <div style={{ padding: "16px 20px", borderBottom: "1px solid #1a1f2e", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <span style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "2px" }}>DEFECT LOG</span>
                {live && <span className="live-indicator" style={{ fontSize: "9px", color: "#34c759", letterSpacing: "1px" }}>● LIVE</span>}
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                {["All", ...SEVERITY].map(s => (
                  <button key={s} className={`btn ${filterSeverity === s ? "active" : ""}`} onClick={() => setFilterSeverity(s)}>{s}</button>
                ))}
              </div>
            </div>
            <div style={{ overflowY: "auto", maxHeight: "360px" }}>
              <table>
                <thead>
                  <tr>
                    <th>TIME</th>
                    <th>SOURCE</th>
                    <th>LINE</th>
                    <th>STATION</th>
                    <th>UNIT ID</th>
                    <th>DEFECT TYPE</th>
                    <th>SEVERITY</th>
                    <th>STATUS</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d, i) => (
                    <tr key={d.id} className={i === 0 && live ? "row-enter" : ""}>
                      <td style={{ color: "#4a5568", fontSize: "11px" }}>{fmtAgo(d.timestamp)}</td>
                      <td>
                        <span className="badge" style={{
                          background: d.source === "cv" ? "rgba(10,132,255,0.12)" : "rgba(255,149,0,0.08)",
                          color: d.source === "cv" ? "#0a84ff" : "#ff9500",
                        }}>{d.source === "cv" ? "◉ CV" : "⬡ SENSOR"}</span>
                      </td>
                      <td style={{ color: "#8892aa" }}>{d.line}</td>
                      <td style={{ color: "#8892aa" }}>{d.station}</td>
                      <td style={{ color: "#ccd6f6", fontWeight: 500 }}>{d.unit}</td>
                      <td style={{ color: "#8892aa" }}>{d.type}</td>
                      <td><span className="badge" style={{ background: sevBg[d.severity], color: sevColor[d.severity] }}>{d.severity}</span></td>
                      <td><span style={{ fontSize: "10px", color: d.resolved ? "#34c759" : "#ff9500" }}>{d.resolved ? "✓ Resolved" : "○ Open"}</span></td>
                      <td>{!d.resolved && <button className="resolve-btn" onClick={() => resolveDefect(d.id)}>Resolve</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ── OpenCV Vision Panel ── */}
        <div className="card" style={{ padding: "20px", marginBottom: "16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <span style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "2px" }}>COMPUTER VISION INSPECTION — OpenCV Pipeline</span>
              {cvActive && (
                <span style={{ fontSize: "9px", color: backendOnline ? "#34c759" : "#ff3b30", letterSpacing: "1px" }}>
                  {backendOnline ? "● BACKEND CONNECTED" : "● BACKEND OFFLINE"}
                </span>
              )}
            </div>
            <button
              className={`btn ${cvActive ? "danger" : "green-btn"}`}
              onClick={() => { setCvActive(v => !v); if (cvActive) setCvStats({ defects: [], contour_count: 0, edge_count: 0, anomaly_detected: false }); }}
            >
              {cvActive ? "⏹ STOP CAMERA" : "▶ START CV INSPECTION"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 300px", gap: "16px" }}>

            {/* Live Feed */}
            <div style={{ background: "#080a0e", border: "1px solid #1a1f2e", borderRadius: "4px", overflow: "hidden", aspectRatio: "16/9", position: "relative" }}>
              {cvActive && backendOnline ? (
                <>
                  <img src="http://localhost:8000/video" alt="CV Feed" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  <div style={{ position: "absolute", top: "8px", right: "8px", background: "rgba(0,0,0,0.6)", padding: "4px 10px", borderRadius: "3px", fontSize: "10px", color: "#34c759", letterSpacing: "1px" }}>
                    ● REC
                  </div>
                </>
              ) : cvActive && !backendOnline ? (
                <div className="camera-offline">
                  <div style={{ fontSize: "28px", marginBottom: "8px" }}>⚠</div>
                  <div style={{ fontSize: "11px", letterSpacing: "2px", color: "#ff3b30" }}>BACKEND OFFLINE</div>
                  <div style={{ fontSize: "10px", marginTop: "6px", color: "#4a5568" }}>Run: uvicorn main:app --reload --port 8000</div>
                </div>
              ) : (
                <div className="camera-offline">
                  <div style={{ fontSize: "32px", marginBottom: "8px" }}>◉</div>
                  <div style={{ fontSize: "11px", letterSpacing: "2px" }}>CAMERA OFFLINE</div>
                  <div style={{ fontSize: "10px", marginTop: "4px" }}>Click START CV INSPECTION to activate</div>
                </div>
              )}
            </div>

            {/* CV Metrics + Pipeline */}
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {[
                { label: "CANNY EDGES DETECTED", value: cvStats.edge_count, color: "#0a84ff" },
                { label: "CONTOURS FOUND", value: cvStats.contour_count, color: "#ff9500" },
                { label: "DEFECTS IN FRAME", value: cvStats.defects?.length ?? 0, color: (cvStats.defects?.length ?? 0) > 0 ? "#ff3b30" : "#34c759" },
                { label: "COLOR ANOMALY", value: cvStats.anomaly_detected ? "DETECTED" : "NONE", color: cvStats.anomaly_detected ? "#ff3b30" : "#34c759" },
              ].map(m => (
                <div key={m.label} style={{ background: "#0d1018", border: "1px solid #1a1f2e", borderRadius: "3px", padding: "10px 14px" }}>
                  <div style={{ fontSize: "9px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "4px" }}>{m.label}</div>
                  <div style={{ fontFamily: "'Bebas Neue'", fontSize: "24px", color: m.color }}>{m.value}</div>
                </div>
              ))}

              {/* Pipeline Stages */}
              <div style={{ background: "#0d1018", border: "1px solid #1a1f2e", borderRadius: "3px", padding: "12px 14px" }}>
                <div style={{ fontSize: "9px", color: "#4a5568", letterSpacing: "1.5px", marginBottom: "10px" }}>CV PIPELINE STAGES</div>
                {[
                  { name: "ROI Crop", desc: "Centre 60% inspection window" },
                  { name: "Gaussian Blur", desc: "5×5 kernel noise reduction" },
                  { name: "Canny Edges", desc: "Threshold 50 / 150" },
                  { name: "Contour Fit", desc: "Min area: 120px²" },
                  { name: "HSV Anomaly", desc: "Rust & burn detection" },
                ].map((stage) => (
                  <div key={stage.name} style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "7px" }}>
                    <div className="cv-pipeline-dot" style={{ background: cvActive && backendOnline ? "#34c759" : "#2a2f3e" }} />
                    <div>
                      <div style={{ fontSize: "10px", color: cvActive && backendOnline ? "#ccd6f6" : "#4a5568" }}>{stage.name}</div>
                      <div style={{ fontSize: "9px", color: "#3a3f50" }}>{stage.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* ── Defect Distribution ── */}
        <div className="card" style={{ padding: "20px", marginBottom: "16px" }}>
          <div style={{ fontSize: "10px", color: "#4a5568", letterSpacing: "2px", marginBottom: "16px" }}>DEFECT TYPE DISTRIBUTION</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: "10px" }}>
            {DEFECT_TYPES.map(type => {
              const count = defects.filter(d => d.type === type).length;
              const pct = defects.length ? Math.round((count / defects.length) * 100) : 0;
              const criticalCount = defects.filter(d => d.type === type && d.severity === "Critical").length;
              const isCvType = type === "Color Anomaly";
              return (
                <div key={type} style={{ background: "#0d1018", border: `1px solid ${isCvType ? "rgba(10,132,255,0.2)" : "#1a1f2e"}`, borderRadius: "4px", padding: "12px" }}>
                  {isCvType && <div style={{ fontSize: "8px", color: "#0a84ff", letterSpacing: "1px", marginBottom: "4px" }}>◉ CV</div>}
                  <div style={{ fontSize: "11px", color: "#ccd6f6", marginBottom: "8px", lineHeight: 1.3 }}>{type}</div>
                  <div style={{ fontFamily: "'Bebas Neue'", fontSize: "26px", color: criticalCount > 0 ? "#ff3b30" : isCvType ? "#0a84ff" : "#8892aa" }}>{count}</div>
                  <div style={{ height: "2px", background: "#1a1f2e", borderRadius: "1px", marginTop: "6px", marginBottom: "4px" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: criticalCount > 0 ? "#ff3b30" : isCvType ? "#0a84ff" : "#4a5568", borderRadius: "1px", transition: "width 0.5s" }} />
                  </div>
                  <div style={{ fontSize: "10px", color: "#4a5568" }}>{pct}% of total</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Footer ── */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: "10px", color: "#2a2f3e", letterSpacing: "1px" }}>NEXUS QC MONITOR v2.5.0 · ISO 9001:2015 · OpenCV 4.x · FastAPI Backend</div>
          <div style={{ fontSize: "10px", color: "#2a2f3e" }}>SHIFT: DAY ● PLANT: FACILITY-01 ● MFG EXEC PORTFOLIO</div>
        </div>

      </div>
    </div>
  );
}