# Rename AI

Rename AI osserva una cartella e rinomina automaticamente i nuovi documenti usando un modello Ollama eseguito sul computer. Il contenuto non viene inviato a servizi cloud.

## Funzioni

- App nella barra di sistema per macOS e Windows.
- Supporto per PDF, DOCX, XLSX, PPTX, TXT, RTF, CSV, JPG, PNG, HEIC e TIFF.
- Analisi di documenti testuali, PDF scansionati e immagini.
- Nomi nel formato `YYYY-MM-DD - Titolo.ext`; la data viene omessa se non è presente nel documento.
- Cronologia, ripetizione degli errori e annullamento delle rinomine.
- Nessuna elaborazione dei file già presenti durante la prima configurazione e nessuna scansione delle sottocartelle.

## Prerequisiti

- [Ollama](https://ollama.com/download) in esecuzione sul computer.
- Modello consigliato: `gemma3:4b`. L'app può scaricarlo durante la configurazione iniziale.

## Sviluppo

```bash
npm install
npm run dev
```

Comandi di verifica e distribuzione:

```bash
npm test
npm run build
npm run dist:mac
npm run dist:win
```

Gli artefatti vengono salvati in `release/`. Le build MVP non sono firmate pubblicamente: macOS Gatekeeper e Windows SmartScreen possono quindi mostrare un avviso al primo avvio.

## Comportamento sicuro

Rename AI non sovrascrive mai un file. In caso di collisione aggiunge `(2)`, `(3)` e così via. File non supportati, cifrati o riconosciuti con bassa affidabilità rimangono invariati e vengono segnalati nella cronologia.
