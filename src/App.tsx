import { useEffect, useMemo, useState } from "react";
import type { AppSnapshot, HistoryEntry } from "../electron/types";

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [modelDraft, setModelDraft] = useState("gemma3:4b");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void run("load", () => window.renameAI.getSnapshot(), false);
    return window.renameAI.onSnapshot((next) => {
      setSnapshot(next);
      setModelDraft(next.settings.model);
    });
  }, []);

  const onboardingComplete = useMemo(
    () => Boolean(snapshot?.settings.watchedFolder && snapshot.ollamaAvailable && snapshot.modelAvailable),
    [snapshot],
  );

  async function run(
    label: string,
    action: () => Promise<AppSnapshot>,
    showBusy = true,
  ): Promise<void> {
    if (showBusy) setBusy(label);
    setError(null);
    try {
      const next = await action();
      setSnapshot(next);
      setModelDraft(next.settings.model);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (showBusy) setBusy(null);
    }
  }

  if (!snapshot) {
    return <main className="loading"><div className="spinner" /><p>Avvio di Rename AI…</p></main>;
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <div className="brand-mark" aria-hidden="true">R</div>
        <div>
          <p className="eyebrow">ASSISTENTE LOCALE PER I DOCUMENTI</p>
          <h1>Rename AI</h1>
          <p className="subtitle">Lascia un file nella cartella. Al nome pensiamo noi.</p>
        </div>
        <StatusBadge status={snapshot.status} label={snapshot.statusMessage} />
      </header>

      {error && <div className="alert"><span>{error}</span><button onClick={() => setError(null)}>Chiudi</button></div>}

      {!onboardingComplete && (
        <section className="setup-panel">
          <div className="section-heading">
            <div><p className="step-label">PRIMA CONFIGURAZIONE</p><h2>Tre passaggi, tutto in locale</h2></div>
            <span className="privacy-pill">Nessun cloud</span>
          </div>
          <div className="setup-grid">
            <SetupCard
              number="01"
              title="Ollama"
              state={snapshot.ollamaAvailable ? "Pronto" : "Da installare"}
              complete={snapshot.ollamaAvailable}
            >
              <p>Il motore AI gira esclusivamente sul tuo computer.</p>
              {!snapshot.ollamaAvailable && (
                <button className="secondary" onClick={() => void window.renameAI.openOllamaDownload()}>Scarica Ollama</button>
              )}
              <button className="text-button" onClick={() => void run("refresh", () => window.renameAI.getSnapshot())}>Verifica di nuovo</button>
            </SetupCard>
            <SetupCard
              number="02"
              title="Modello AI"
              state={snapshot.modelAvailable ? "Pronto" : "Da scaricare"}
              complete={snapshot.modelAvailable}
            >
              <p><strong>{snapshot.settings.model}</strong> comprende testo e immagini.</p>
              {snapshot.ollamaAvailable && !snapshot.modelAvailable && (
                <button className="secondary" disabled={busy === "pull"} onClick={() => void run("pull", () => window.renameAI.pullModel())}>
                  {snapshot.pullProgress != null ? `Download ${snapshot.pullProgress}%` : "Scarica modello"}
                </button>
              )}
              {snapshot.pullProgress != null && <progress value={snapshot.pullProgress} max="100" />}
            </SetupCard>
            <SetupCard
              number="03"
              title="Cartella"
              state={snapshot.settings.watchedFolder ? "Scelta" : "Da scegliere"}
              complete={Boolean(snapshot.settings.watchedFolder)}
            >
              <p className="folder-preview">{snapshot.settings.watchedFolder ?? "Nessuna cartella selezionata"}</p>
              <button className="secondary" onClick={() => void run("folder", () => window.renameAI.chooseFolder())}>Scegli cartella</button>
            </SetupCard>
          </div>
        </section>
      )}

      <section className="dashboard-grid">
        <article className="card watch-card">
          <div className="card-title-row"><div><p className="step-label">MONITORAGGIO</p><h2>Cartella osservata</h2></div><Toggle checked={snapshot.settings.enabled} onChange={(enabled) => void run("toggle", () => window.renameAI.updateSettings({ enabled }))} /></div>
          <div className="folder-box">
            <span className="folder-icon">⌁</span>
            <div><strong>{basename(snapshot.settings.watchedFolder) || "Nessuna cartella"}</strong><small>{snapshot.settings.watchedFolder ?? "Completa la configurazione"}</small></div>
          </div>
          <div className="button-row">
            <button className="primary" onClick={() => void run("folder", () => window.renameAI.chooseFolder())}>Cambia cartella</button>
            {snapshot.settings.watchedFolder && <button className="secondary" onClick={() => void window.renameAI.openPath(snapshot.settings.watchedFolder!)}>Apri</button>}
          </div>
          <p className="hint">Solo i nuovi file nella cartella principale. Le sottocartelle non vengono toccate.</p>
        </article>

        <article className="card settings-card">
          <p className="step-label">IMPOSTAZIONI</p><h2>Comportamento</h2>
          <label className="field-label" htmlFor="model">Modello Ollama</label>
          <div className="inline-field">
            <input id="model" value={modelDraft} onChange={(event) => setModelDraft(event.target.value)} />
            <button className="secondary" disabled={!modelDraft.trim() || modelDraft === snapshot.settings.model} onClick={() => void run("model", () => window.renameAI.updateSettings({ model: modelDraft.trim() }))}>Salva</button>
          </div>
          <SettingRow title="Avvia al login" description="Rename AI si mette al lavoro appena accendi il computer.">
            <Toggle checked={snapshot.settings.launchAtLogin} onChange={(launchAtLogin) => void run("login", () => window.renameAI.updateSettings({ launchAtLogin }))} />
          </SettingRow>
          <div className="format-list"><span>PDF</span><span>Office</span><span>Testo</span><span>Immagini</span></div>
        </article>
      </section>

      <section className="history-section">
        <div className="section-heading"><div><p className="step-label">CRONOLOGIA</p><h2>Ultime attività</h2></div><span className="count-pill">{snapshot.history.length}</span></div>
        {snapshot.history.length === 0 ? (
          <div className="empty-state"><div className="empty-icon">＋</div><h3>Qui compariranno le rinomine</h3><p>Aggiungi un file alla cartella osservata per iniziare.</p></div>
        ) : (
          <div className="history-list">
            {snapshot.history.slice(0, 30).map((entry) => (
              <HistoryRow
                key={entry.id}
                entry={entry}
                disabled={busy != null}
                onUndo={() => void run("undo", () => window.renameAI.undo(entry.id))}
                onRetry={() => void run("retry", () => window.renameAI.retry(entry.id))}
              />
            ))}
          </div>
        )}
      </section>
      <footer><span>Elaborazione locale tramite Ollama</span><span>Rename AI 0.1.0</span></footer>
    </main>
  );
}

function SetupCard({ number, title, state, complete, children }: { number: string; title: string; state: string; complete: boolean; children: React.ReactNode }) {
  return <article className={`setup-card ${complete ? "complete" : ""}`}><div className="setup-card-top"><span className="number">{number}</span><span className="state-dot">{complete ? "✓" : "•"} {state}</span></div><h3>{title}</h3>{children}</article>;
}

function StatusBadge({ status, label }: { status: AppSnapshot["status"]; label: string }) {
  return <div className={`status-badge ${status}`}><span className="pulse" /><div><small>STATO</small><strong>{label}</strong></div></div>;
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return <button aria-label={checked ? "Disattiva" : "Attiva"} aria-pressed={checked} className={`toggle ${checked ? "on" : ""}`} onClick={() => onChange(!checked)}><span /></button>;
}

function SettingRow({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <div className="setting-row"><div><strong>{title}</strong><small>{description}</small></div>{children}</div>;
}

function HistoryRow({ entry, disabled, onUndo, onRetry }: { entry: HistoryEntry; disabled: boolean; onUndo: () => void; onRetry: () => void }) {
  const oldName = basename(entry.originalPath);
  const newName = basename(entry.currentPath);
  return <article className={`history-row ${entry.status}`}>
    <span className="history-status">{entry.status === "renamed" ? "✓" : entry.status === "undone" ? "↶" : "!"}</span>
    <div className="history-content">
      <div className="history-title"><strong>{entry.status === "failed" ? oldName : newName}</strong><time>{formatTime(entry.timestamp)}</time></div>
      {entry.status === "renamed" && <p><span>{oldName}</span><b>→</b><span>{newName}</span></p>}
      {entry.status === "failed" && <p className="error-copy">{entry.error}</p>}
      {entry.status === "undone" && <p>Nome originale ripristinato.</p>}
    </div>
    {entry.status === "renamed" && <button className="row-action" disabled={disabled} onClick={onUndo}>Annulla</button>}
    {entry.status === "failed" && <button className="row-action" disabled={disabled} onClick={onRetry}>Riprova</button>}
  </article>;
}

function basename(value: string | null): string {
  if (!value) return "";
  return value.split(/[\\/]/).filter(Boolean).pop() ?? value;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
