import { useCallback, useEffect, useRef, useState } from "react";
import { api, domofonEventsWsUrl, guardIncidentClipUrl } from "../api";
import type { GuardCameraConfig, GuardIncident } from "../types";

interface GuardCameraPanelProps {
  onToast?: (text: string) => void;
}

const DEFAULT_CAMERA: GuardCameraConfig = {
  roi: { x: 0.15, y: 0.15, width: 0.7, height: 0.7 },
  enabled: true,
};

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, Number(val.toFixed(2))));
}

function formatDeadline(val?: number | string): string {
  if (val === undefined || val === null || val === "") return "";
  const ms = typeof val === "number" ? (val < 1e12 ? val * 1000 : val) : Date.parse(val);
  if (Number.isNaN(ms)) return String(val);
  return new Date(ms).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function GuardCameraPanel({ onToast }: GuardCameraPanelProps) {
  const [sourceMode, setSourceMode] = useState<"camera" | "file" | null>(null);
  const [fileKind, setFileKind] = useState<"video" | "image" | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [fpsCount, setFpsCount] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [cameraCfg, setCameraCfg] = useState<GuardCameraConfig>(DEFAULT_CAMERA);
  const [savingRoi, setSavingRoi] = useState(false);

  const [incidents, setIncidents] = useState<GuardIncident[]>([]);
  const [warningBanner, setWarningBanner] = useState<{ incidentId: number; text: string } | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [clipIncident, setClipIncident] = useState<GuardIncident | null>(null);
  const [dialerOpen, setDialerOpen] = useState(false);
  const [dialerCalling, setDialerCalling] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const sentCounterRef = useRef(0);
  const audioUnlockedRef = useRef(false);
  const spokenWarningIdsRef = useRef<Set<number>>(new Set());

  const triggerWarningNotice = useCallback((incidentId: number, reason?: string) => {
    const text = reason?.trim() || `Ostrzeżenie Strażnika (incydent #${incidentId}) — potwierdź obecność.`;
    setWarningBanner({ incidentId, text });
    if (spokenWarningIdsRef.current.has(incidentId)) return;
    spokenWarningIdsRef.current.add(incidentId);
    if (audioUnlockedRef.current && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "pl-PL";
        window.speechSynthesis.speak(u);
      } catch {
        // fallback to yellow text banner only
      }
    }
  }, []);

  const loadGuardData = useCallback(async () => {
    try {
      const [incRes, camRes] = await Promise.all([api.getGuardIncidents(), api.getGuardCamera()]);
      const list = incRes.incidents ?? [];
      setIncidents(list);
      if (camRes?.roi) setCameraCfg(camRes);
      const activeWarn = list.find((inc) => inc.status === "warning");
      if (activeWarn) {
        triggerWarningNotice(activeWarn.id, activeWarn.reason);
      } else {
        setWarningBanner((prev) => {
          if (!prev) return null;
          const stillActive = list.some((inc) => inc.id === prev.incidentId && inc.status === "warning");
          return stillActive ? prev : null;
        });
      }
    } catch {
      // keep current state on transient network errors
    }
  }, [triggerWarningNotice]);

  useEffect(() => {
    void loadGuardData();
    const timer = window.setInterval(() => {
      void loadGuardData();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadGuardData]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(domofonEventsWsUrl());
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            type?: string;
            incident_id?: number;
            status?: string;
            deadline?: string;
            reason?: string;
          };
          if (msg.type && msg.type.startsWith("guard.") && msg.incident_id) {
            void loadGuardData();
            if (msg.type === "guard.warning") {
              triggerWarningNotice(msg.incident_id, msg.reason);
              onToast?.(`Strażnik: ${msg.reason ?? msg.type}`);
            } else if (msg.type === "guard.alarm") {
              setWarningBanner((prev) => (prev?.incidentId === msg.incident_id ? null : prev));
              onToast?.(`Strażnik: ${msg.reason ?? msg.type}`);
            } else if (msg.type === "guard.cleared") {
              setWarningBanner((prev) => (prev?.incidentId === msg.incident_id ? null : prev));
            }
          }
        } catch {
          // ignore malformed WS frames
        }
      };
    } catch {
      // WS optional; polling fallback stays active
    }
    return () => {
      ws?.close();
    };
  }, [loadGuardData, onToast, triggerWarningNotice]);

  const stopMedia = useCallback(() => {
    setStreaming(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopMedia();
      if (fileUrl) URL.revokeObjectURL(fileUrl);
    };
  }, [stopMedia, fileUrl]);

  async function startWebcam() {
    audioUnlockedRef.current = true;
    setCameraError(null);
    stopMedia();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Przeglądarka nie obsługuje getUserMedia.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setSourceMode("camera");
      setFileKind(null);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStreaming(true);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Nie udało się uruchomić kamery.");
    }
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    audioUnlockedRef.current = true;
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    stopMedia();
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    const nextUrl = URL.createObjectURL(file);
    setFileUrl(nextUrl);
    setSourceMode("file");
    if (file.type.startsWith("image/")) {
      setFileKind("image");
      setStreaming(true);
    } else {
      setFileKind("video");
      setStreaming(true);
    }
  }

  useEffect(() => {
    if (sourceMode === "file" && fileKind === "video" && videoRef.current && fileUrl) {
      videoRef.current.src = fileUrl;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [sourceMode, fileKind, fileUrl]);

  // 5-10 fps (~6.6 fps / 150ms), max 640px width, 1 request in-flight lock
  useEffect(() => {
    if (!streaming) {
      setFpsCount(0);
      return;
    }

    const sendFrame = () => {
      if (inFlightRef.current || !cameraCfg.enabled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      let srcW = 0;
      let srcH = 0;
      let sourceEl: HTMLVideoElement | HTMLImageElement | null = null;

      if (sourceMode === "camera" || (sourceMode === "file" && fileKind === "video")) {
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.videoWidth === 0) return;
        srcW = v.videoWidth;
        srcH = v.videoHeight;
        sourceEl = v;
      } else if (sourceMode === "file" && fileKind === "image") {
        const img = imgRef.current;
        if (!img || !img.complete || img.naturalWidth === 0) return;
        srcW = img.naturalWidth;
        srcH = img.naturalHeight;
        sourceEl = img;
      }

      if (!sourceEl || srcW === 0 || srcH === 0) return;

      const scale = Math.min(1, 640 / srcW);
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));
      canvas.width = targetW;
      canvas.height = targetH;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(sourceEl, 0, 0, targetW, targetH);

      inFlightRef.current = true;
      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            inFlightRef.current = false;
            return;
          }
          try {
            await api.sendGuardCameraFrame(blob);
            sentCounterRef.current += 1;
          } catch {
            // ignore transient frame upload failure
          } finally {
            inFlightRef.current = false;
          }
        },
        "image/jpeg",
        0.65,
      );
    };

    const frameTimer = window.setInterval(sendFrame, 150);
    const fpsTimer = window.setInterval(() => {
      setFpsCount(sentCounterRef.current);
      sentCounterRef.current = 0;
    }, 1000);

    return () => {
      window.clearInterval(frameTimer);
      window.clearInterval(fpsTimer);
    };
  }, [streaming, sourceMode, fileKind, cameraCfg.enabled]);

  function updateRoiField(key: keyof GuardCameraConfig["roi"], raw: number) {
    const val = clamp01(raw);
    setCameraCfg((prev) => {
      const next = { ...prev.roi, [key]: val };
      if (next.x + next.width > 1) {
        if (key === "x") next.width = clamp01(1 - next.x);
        else next.x = clamp01(1 - next.width);
      }
      if (next.y + next.height > 1) {
        if (key === "y") next.height = clamp01(1 - next.y);
        else next.y = clamp01(1 - next.height);
      }
      return { ...prev, roi: next };
    });
  }

  async function saveCameraConfig(nextCfg?: GuardCameraConfig) {
    const payload = nextCfg ?? cameraCfg;
    setSavingRoi(true);
    try {
      await api.putGuardCamera(payload);
      onToast?.("Zapisano konfigurację ROI kamery.");
    } catch {
      onToast?.("Nie udało się zapisać ROI.");
    } finally {
      setSavingRoi(false);
    }
  }

  async function handleConfirmIncident(id: number) {
    setConfirmingId(id);
    try {
      await api.confirmGuardIncident(id);
      onToast?.("Potwierdzono: to domownik.");
      await loadGuardData();
    } catch {
      onToast?.("Błąd potwierdzania incydentu.");
    } finally {
      setConfirmingId(null);
    }
  }

  return (
    <div className="guard-camera-section">
      <div className="guard-camera-card">
        <div className="guard-camera-head">
          <div>
            <h3>Kamera Strażnika &amp; ROI</h3>
            <p className="muted small">
              Źródło podglądu (kamera laptopa lub plik) + strefa detekcji 0..1 ({streaming ? `${fpsCount} kl./s` : "zatrzymana"})
            </p>
          </div>
          <div className="guard-camera-actions">
            <button type="button" className="btn btn-primary" onClick={() => void startWebcam()}>
              Kamera laptopa
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
              Plik wideo/obraz
            </button>
            {streaming && (
              <button type="button" className="btn btn-ghost" onClick={stopMedia}>
                Stop
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,image/*"
              style={{ display: "none" }}
              onChange={handleFileSelected}
            />
          </div>
        </div>

        {cameraError && <div className="guard-camera-error">{cameraError}</div>}
        {warningBanner && (
          <div className="guard-warning-banner" role="alert">
            <strong>Ostrzeżenie Strażnika:</strong> {warningBanner.text}
          </div>
        )}

        <div className="guard-camera-grid">
          <div className="guard-camera-stage">
            {sourceMode === "file" && fileKind === "image" && fileUrl ? (
              <img ref={imgRef} src={fileUrl} alt="Podgląd pliku strażnika" className="guard-camera-media" />
            ) : (
              <video
                ref={videoRef}
                muted
                playsInline
                loop
                autoPlay
                className="guard-camera-media"
                style={{ display: sourceMode ? "block" : "none" }}
              />
            )}
            {!sourceMode && (
              <div className="guard-camera-placeholder">
                Wybierz „Kamera laptopa” lub „Plik wideo/obraz”, aby wysyłać klatki JPEG do Strażnika.
              </div>
            )}
            <div
              className="guard-roi-overlay"
              style={{
                left: `${cameraCfg.roi.x * 100}%`,
                top: `${cameraCfg.roi.y * 100}%`,
                width: `${cameraCfg.roi.width * 100}%`,
                height: `${cameraCfg.roi.height * 100}%`,
                opacity: cameraCfg.enabled ? 1 : 0.4,
              }}
            >
              <span>ROI</span>
            </div>
            <canvas ref={canvasRef} style={{ display: "none" }} />
          </div>

          <div className="guard-roi-controls">
            <label className="guard-roi-toggle">
              <input
                type="checkbox"
                checked={cameraCfg.enabled}
                onChange={(e) => {
                  const next = { ...cameraCfg, enabled: e.target.checked };
                  setCameraCfg(next);
                  void saveCameraConfig(next);
                }}
              />
              <span>Analiza kamery aktywna</span>
            </label>

            <div className="guard-roi-sliders">
              <label>
                <span>X: {cameraCfg.roi.x.toFixed(2)}</span>
                <input
                  type="range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  value={cameraCfg.roi.x}
                  onChange={(e) => updateRoiField("x", Number(e.target.value))}
                />
              </label>
              <label>
                <span>Y: {cameraCfg.roi.y.toFixed(2)}</span>
                <input
                  type="range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  value={cameraCfg.roi.y}
                  onChange={(e) => updateRoiField("y", Number(e.target.value))}
                />
              </label>
              <label>
                <span>Szer.: {cameraCfg.roi.width.toFixed(2)}</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={cameraCfg.roi.width}
                  onChange={(e) => updateRoiField("width", Number(e.target.value))}
                />
              </label>
              <label>
                <span>Wys.: {cameraCfg.roi.height.toFixed(2)}</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={cameraCfg.roi.height}
                  onChange={(e) => updateRoiField("height", Number(e.target.value))}
                />
              </label>
            </div>

            <div className="guard-roi-presets">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCameraCfg((p) => ({ ...p, roi: { x: 0.15, y: 0.15, width: 0.7, height: 0.7 } }))}
              >
                Środek
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCameraCfg((p) => ({ ...p, roi: { x: 0, y: 0, width: 1, height: 1 } }))}
              >
                Pełny kadr
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingRoi}
                onClick={() => void saveCameraConfig()}
              >
                {savingRoi ? "Zapisywanie..." : "Zapisz ROI"}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="guard-camera-card">
        <div className="guard-camera-head">
          <div>
            <h3>Incydenty Strażnika ({incidents.length})</h3>
            <p className="muted small">Alerty wykryte przez kamerę lub nieobecność domowników</p>
          </div>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              setDialerCalling(false);
              setDialerOpen(true);
            }}
          >
            112 (Symulacja DEMO)
          </button>
        </div>

        {incidents.length === 0 ? (
          <p className="muted small">Brak aktywnych incydentów.</p>
        ) : (
          <div className="guard-incidents-list">
            {incidents.map((inc) => (
              <div key={inc.id} className="guard-incident-row">
                <div className="guard-incident-info">
                  <div className="guard-incident-title">
                    <span className={`guard-status-pill status-${inc.status}`}>{inc.status}</span>
                    <strong>{inc.reason || `Incydent #${inc.id}`}</strong>
                  </div>
                  <div className="muted small">
                    Otwarto: {formatDeadline(inc.opened_at)}
                    {inc.deadline ? ` · Termin: ${formatDeadline(inc.deadline)}` : ""}
                  </div>
                </div>
                <div className="guard-incident-btns">
                  {inc.has_clip && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setClipIncident(inc)}
                    >
                      Podgląd klipu
                    </button>
                  )}
                  {inc.status !== "cleared" && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={confirmingId === inc.id}
                      onClick={() => void handleConfirmIncident(inc.id)}
                    >
                      {confirmingId === inc.id ? "..." : "To ja"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {clipIncident && (
        <div className="guard-modal-backdrop" onClick={() => setClipIncident(null)}>
          <div className="guard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="guard-modal-head">
              <h4>Klip incydentu #{clipIncident.id}</h4>
              <button type="button" className="btn btn-ghost" onClick={() => setClipIncident(null)}>
                Zamknij
              </button>
            </div>
            <img
              src={guardIncidentClipUrl(clipIncident.id)}
              alt={`Klip incydentu ${clipIncident.id}`}
              className="guard-clip-img"
            />
          </div>
        </div>
      )}

      {dialerOpen && (
        <div className="guard-modal-backdrop" onClick={() => setDialerOpen(false)}>
          <div className="guard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="guard-modal-head">
              <h4>Symulator połączenia 112 (DEMO)</h4>
              <button type="button" className="btn btn-ghost" onClick={() => setDialerOpen(false)}>
                Zamknij
              </button>
            </div>
            <p className="muted small">
              Tryb demonstracyjny — aplikacja nie wykonuje prawdziwych połączeń alarmowych na numer 112.
            </p>
            <div className="guard-dialer-box">
              <div className="guard-dialer-num">112</div>
              <div className="muted small">
                {dialerCalling ? "Symulowanie połączenia alarmowego..." : "Gotowy do symulacji"}
              </div>
              <div className="guard-dialer-actions">
                {!dialerCalling ? (
                  <button type="button" className="btn btn-danger" onClick={() => setDialerCalling(true)}>
                    Symuluj połączenie
                  </button>
                ) : (
                  <button type="button" className="btn btn-secondary" onClick={() => setDialerCalling(false)}>
                    Zakończ symulację
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
