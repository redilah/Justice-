# Justice King v2.0 — Asisten Desktop Windows Otonom Lokal

Justice King v2.0 adalah **pembangunan ulang total (*clean-slate rewrite*)** yang menghapus arsitektur lama berbasis puluhan spawn PowerShell dan mengadopsi pola arsitektur terbaik dari **[walidboulanouar/freefall](https://github.com/walidboulanouar/freefall) v0.3.0** (lisensi MIT), disesuaikan penuh untuk Windows dan tetap mematuhi **Zero Cloud LLM Policy** & **Zero Paid Token Policy**.

---

## Peningkatan Utama dari v1 ke v2.0

- **Satu Native Host C# Persisten (`core/nativeHost.js`)** — Mengkompilasi engine Win32 + UIAutomation sekali saat boot (RPC JSONL Base64 tanpa risiko escaping), menggantikan 70+ panggilan spawn `powershell.exe` lama.
- **Input Bertag & Aman (`OUR_TAG`)** — `SendInput` DPI-aware multi-monitor + `KEYEVENTF_UNICODE` per-karakter (`TYPE_GAP_MS = 15ms`, batas aman 1.000 karakter) + tag `dwExtraInfo = 0x4A555354`.
- **Kill-Switch Global & User Interrupt Yield** — Hook `WH_KEYBOARD_LL` + `WH_MOUSE_LL` (listen-only) mendeteksi tekan **`Esc` 2× dalam 1 detik** kapan saja dan otomatis menyerahkan kendali bila pengguna mengklik/mengetik sendiri.
- **Mode `Live` & `Dry-Run`** — Simulasi aman dengan kotak sorot target riil (berwarna biru putus-putus) di koordinat UIA sebenarnya tanpa mengklik.
- **SafetyGate Bilingual (`core/safety.js`)** — Fast-path aman untuk kolom teks biasa, blokir injeksi shell berbahaya & `Ctrl+Alt+Del`, konfirmasi wajib untuk `kirim/send`, `hapus/delete`, `bayar/pay`, `transfer`, `password/sandi`, `Win+L`, `Win+R`, `Alt+F4`, dan sanitasi karakter Unicode tak terlihat (`Cf`).
- **UIA Layered Snapshot & Fail-Closed (`core/elements.js`)** — Prioritas `dialog` → `menu` → `popover` → `sheet` → `content`, validasi `STALE_REF`, dan **tidak pernah lagi klik buta di tengah layar**.
- **Single-Source-of-Truth Grammar (`core/grammar.js`)** — Parser 0ms bilingual ID+EN (buka app, YouTube search, scroll halaman/notch, `lagi` / `sedikit lagi` dalam 15 detik, tab, zoom, find, minimize/maximize/close, allow/deny, memori, stop/konfirmasi). Tidak ada lagi duplikasi regex di `public/cursor.js`.
- **AudioWorklet + AdaptiveEnergyVAD + Early STT (`public/audio-worklet.js`, `public/vad.js`, `core/stt.js`)** — Mengganti `ScriptProcessorNode` usang dengan adaptive noise floor, **noise escape 750ms** (tahan suara kipas/AC), transkripsi awal lokal saat jeda singkat, dan perbaikan bug STT lokal agar tidak lagi memaksa `language: 'english'`.
- **ChangeGate Vision & Password Masking (`core/changeGate.js`)** — Thumbnail grayscale `96×60` (MAD diff, threshold `1.5`, heartbeat `2000ms`) dan penghitaman area `IsPassword` sebelum frame disimpan di memori.
- **Dashboard Apple Design Pure White (`public/index.html`) + SSE Realtime** — Tanpa polling lambat, lengkap dengan tab Ringkasan, Layar & Elemen UIA, Aktivitas, Memori (`gemini.md`), dan Pengaturan.
- **MCP Server Ramping (`core/mcpServer.js`)** — Jalur `HTTP /api/mcp` dan `--stdio` (`npm run mcp`).

---

## Struktur Proyek

```text
├── config.js               # Konfigurasi lokal (.env)
├── main.js                 # Electron Main (Cursor Overlay + Dashboard tersembunyi)
├── preload.js              # IPC bridge aman
├── server.js               # Server HTTP + SSE lokal (127.0.0.1:3741)
├── JALANKAN_ASISTEN.bat    # Peluncur 1-klik Windows
├── Kursor.svg              # Ikon kursor oranye
├── gemini.md               # Memori persisten jangka panjang
├── core/
│   ├── nativeHost.js       # C# STA daemon (SendInput OUR_TAG, Hooks, UIA, BitBlt)
│   ├── killswitch.js       # KillSwitch Esc 2×
│   ├── safety.js           # SafetyGate bilingual ID + EN
│   ├── elements.js         # ElementStore, layer priority, STALE_REF, Cf sanitization
│   ├── grammar.js          # Unified CommandGrammar 0ms
│   ├── changeGate.js       # Deteksi perubahan layar 96×60 MAD
│   ├── memory.js           # Baca/simpan/cari/hapus gemini.md
│   ├── stt.js              # Groq Whisper Free Tier + Local ONNX bilingual
│   ├── tts.js              # Edge Neural TTS + MP3 cache
│   ├── session.js          # Orkestrator sesi v2
│   └── mcpServer.js        # JSON-RPC 2.0 MCP Server (HTTP & stdio)
├── public/
│   ├── cursor.html / .css / .js
│   ├── audio-worklet.js
│   ├── vad.js
│   └── index.html / style.css / app.js
└── test/
    ├── run.js              # Test suite offline komprehensif
    └── benchmark.js        # Benchmark latensi p50 / p95 offline
```

---

## Cara Menjalankan

```bash
npm start      # Menjalankan aplikasi Electron penuh (Kursor + Dashboard tersembunyi)
npm run dev    # Menjalankan server HTTP + SSE lokal saja
npm test       # Menjalankan seluruh pengujian offline v2
npm run bench  # Mengukur benchmark latensi p50 / p95
npm run mcp    # Menjalankan MCP server mode stdio
```

> Salin `.env.example` menjadi `.env` jika ingin mengisi `GROQ_API_KEY` (opsional, $0 Free Tier) atau mengubah `JUSTICE_MODE=dry-run`.
