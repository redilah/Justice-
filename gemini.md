# Justice King v2.0 — Memory Core (`gemini.md`)

Dokumen ini adalah memori jangka panjang dan aturan permanen **Justice King v2.0** (arsitektur terinspirasi `walidboulanouar/freefall` v0.3.0).

---

## 1. Aturan Komunikasi & Persona
- **Nama Asisten**: Justice King
- **Bahasa Komunikasi**: **Bahasa Indonesia** untuk seluruh respons, penjelasan, dan laporan.
- **Perintah Suara**: Bilingual (Bahasa Indonesia & Inggris).
- **Respon Singkat & Tegas**:
  - Aksi berhasil: `"Selesai."`
  - Tidak bisa menjawab / di luar kemampuan: **`"Tidak bisa."`** (jangan menulis teks panjang di pill atau bubble).
  - Suara video YouTube / narasi / storytelling (`ignored: true`): **diam 100%** (*silent ignore*), tanpa gerakan, tanpa pill, dan tanpa suara.
- **Batas Pill Progres**: Maksimal `32` karakter.

---

## 2. Preferensi Antarmuka & Living Buddy
- **Gaya Desain Dashboard**: Apple Design System (Pure White `#FBFBFD` / `#FFFFFF`, frosted glass, SSE real-time).
- **Kontrol Dashboard**: Tersembunyi secara default; dibuka dengan suara `"buka dashboard"` atau klik kursor, ditutup dengan `"tutup dashboard"`.
- **Posisi Diam Kursor (`public/buddy.js`)**:
  - Diam tenang di **tengah atas dekat kamera laptop** (`x = 50% width - 14px`, `y = clamp(8..18px, 1.2% height)`), adaptif terhadap semua ukuran layar.
  - **Tidak bergerak/lompat-lompat sendiri** dan **tidak menampilkan pill `"Mendengarkan…"` / `"Siap mendengar"`** sebelum ada perintah nyata.
- **Saat Menjalankan Tugas**: Terbang melengkung Quadratic Bezier 60fps (`translate3d`), menyorot kotak target UIA/OCR riil, lalu kembali diam di dekat kamera setelah selesai.

---

## 3. Arsitektur Teknis Permanen (v2.0)
- **Native Host Persisten (`core/nativeHost.js`)**: Satu daemon C# `.NET` STA (1× kompilasi saat boot via temp `.ps1`) yang menangani `SendInput` DPI-aware bertag `OUR_TAG (0x4A555354)`, hook global `WH_KEYBOARD_LL` + `WH_MOUSE_LL`, UIAutomation `CacheRequest`, GDI capture + masking `IsPassword` + thumbnail `96×60`, **`Windows.Media.Ocr` lokal**, dan **WASAPI Speaker Peak Meter**.
- **Keamanan & Pengaman**:
  - **Global Kill-Switch**: Tekan **`Esc` 2× dalam 1 detik** kapan saja (`core/killswitch.js`).
  - **User Interrupt Yield**: Berhenti otomatis bila pengguna mengklik/mengetik sendiri.
  - **Mode `Live` & `Dry-Run`**: Simulasi aman tanpa klik nyata.
  - **SafetyGate Bilingual (`core/safety.js`)**: Fast-path kolom teks biasa, blokir shell berbahaya & `Ctrl+Alt+Del`, konfirmasi wajib untuk aksi berisiko (`kirim/send`, `hapus/delete`, `bayar/pay`, `transfer`, `password/sandi`, `Win+L`, `Win+R`, `Alt+F4`), sanitasi Unicode `Cf`, dan *fail-closed* (tidak pernah klik buta di tengah layar).
- **Audio & STT Hibrida (`core/stt.js`, `public/audio-worklet.js`, `public/vad.js`)**:
  - `AudioWorkletNode` + `AdaptiveEnergyVAD` (`minDb: -38.0`, `marginDb: 13.0`, `hangoverMs: 450ms`, `noiseEscapeMs: 700ms`, skip klip `< 0.38s`, downsampling box-filter `48kHz → 16kHz`).
  - Primary: **Groq Whisper `whisper-large-v3-turbo` → `whisper-large-v3`** (`$0` Free Tier, 200 RPD terpisah, tanpa `?early=1` saat Groq aktif) dengan **cooldown otomatis `HTTP 429`** (`try again in ...`).
  - Proteksi kuota STT: `hasUsableAudioEnergy` lokal + endpoint `GET /api/speaker` (buang rekaman panjang `> 5.5s` saat speaker aktif agar audio YouTube tidak menghabiskan RPD). Default `SPEAKER_PEAK_THRESHOLD = 0.04`.
  - Fallback offline (hanya jika kedua model Groq gagal/cooldown): `@xenova/transformers` **`Xenova/whisper-tiny`** (bilingual `auto`/`id`/`en`).
  - TTS (`core/tts.js`): Wajib **`msedge-tts >= 2.1.1`** (v2.0.7 kena `HTTP 403`) + timeout `4000 ms`.
- **Otak Intent & Konteks**:
  - Lapis 1 (`0 ms`): **`core/grammar.js`** + **`core/appContext.js`** (profil `YouTube Shorts`, `YouTube`, `WhatsApp`, `Telegram`, `Discord`, `Spotify`, `File Explorer`, `IDE/VS Code`, `Browser`).
  - Lapis 2 (`0 ms`): **`core/thinker.js`** (kalkulator, jam/hari/tanggal, jendela aktif, memori, atau Ollama lokal bila aktif).
  - Lapis 3 (Hibrida `$0`, 0 MB RAM di Intel N100): **`core/groqRouter.js`** (`openai/gpt-oss-20b`, `reasoning_effort: "low"`) **hanya** saat perintah cepat lokal tidak cocok dan untuk memisahkan suara video YouTube (`{"action":"ignore"}`).
  - **Dilarang keras** memanggil **Gemini Cloud LLM** atau API berbayar. Seluruh eksekusi OS, UIA, OCR, dan `SafetyGate` tetap 100% lokal.
- **Pemetaan Aplikasi Utama**:
  - **YouTube / Shorts**: `k`/klik tengah (Play/Pause), `Alt+Left` (keluar dari video → Beranda), `down`/`up` + wheel (scroll Shorts), `youtube_menu` (ikon garis tiga `≡` sejajar header), `youtube_nav` (auto-buka sidebar lalu klik item), kontrol penuh (`m`/`f`/`t`/`i`/`c`/`l`/`j`/`shift+.`/`shift+,`/`shift+n`/`shift+p`/`kualitas`/`cari`).
  - **WhatsApp Desktop/Web**: `tulis <pesan> dan kirim` (auto-fokus input WA → ketik → `Enter`), `wa_nav` (`Chat`, `Status`, `Saluran`, `Komunitas`, `Panggilan`, `Pengaturan`), `buka status <nama>`, `geser status` / `status sebelumnya`, `jeda status`, `tutup status` (`Escape`), `buka chat <nama>`, `kirim pesan ke <nama> bilang <pesan>`, scroll kontekstual panel kiri (`daftar/kontak/nomor`) vs kanan (`percakapan/chat`).
  - **Antigravity / Chat**: `tulis <pesan> dan kirim` otomatis menghapus kata perintah `"tulis"`/`"dan kirim"`, mengoreksi salah dengar `"komen, github"` → `"commit GitHub"`, lalu menekan `Enter`.
  - **Perintah `open`/`buka` & Typo Whisper**: Dukung kata kerja santai (`bukain`/`tutupin`/`pencetin`/`klikin`/`geserin`), hapus koma setelah kata kerja ID & EN (`open,`, `buka,`), koreksi `w.a.` → `whatsapp` & `you too` → `youtube`, dan batasi deteksi domain URL langsung hanya ke TLD valid (cegah `https://w.a`).
- **Guardrail Bug & Reliabilitas Permanen**:
  - **DPI Scaling**: Semua koordinat/rect fisik dari `NativeHost` wajib dikonversi ke CSS DIP memakai `scaleFactor` dan `(originX, originY)` sebelum dirender di overlay `buddy.html`.
  - **Anti-Freeze Overlay (`public/buddy.js`)**: Map state `'executing'` → `'acting'`, guard `if (isSpeaking || isBusy) return;` pada `worklet.port.onmessage`, `AbortController` timeout di `fetch`, `finally { isBusy = false }`, dan safety timeout di `speak()`.
  - **Verifikasi Fokus Windows (`core/nativeHost.js`)**: `window_control('focus')` wajib memakai `AttachThreadInput` dan memverifikasi nyata `GetForegroundWindow() == h` (dilarang hardcode `verified: true`).
  - **Router Filter Ketat Hanya Saat Speaker Aktif**: `core/groqRouter.js` dilarang agresif mengembalikan `ignore` ketika `speakerActive=false`.
- **Zero-Leak Policy**: Dilarang hardcode API key/token di kode. Seluruh rahasia wajib hanya di `.env` dan tercantum di `.gitignore`. Periksa `git diff --cached` sebelum setiap commit/push.

---

## 4. Catatan Memori & Fakta yang Dipelajari (User Memories)
- [Preferensi] (2026-09-09) aku suka musik jazz
- [Preferensi] (2026-09-09) pengguna suka minum kopi di pagi hari
- [Hardware] (2026-12-20) Laptop pengguna Intel N100 (RAM 7.7 GB, ~1.9 GB kosong, Disk C ~28.7 GB kosong, Intel UHD Graphics, skala layar Windows 150% / 144 DPI: 1920×1200 fisik / 1280×752 CSS) — hindari LLM lokal besar yang memakan RAM.
- [Keputusan Arsitektur] (2026-12-20) Menyetujui penggunaan Hybrid Groq Free-Tier Intent Router (`openai/gpt-oss-20b`, `$0`) untuk bahasa bebas dan filter suara video YouTube (`ignore`).
- [Preferensi UI] (2026-12-20) Kursor diam di tengah atas dekat kamera tanpa gerak/pill saat belum ada perintah; respon gagal singkat `"Tidak bisa."`.
- [Bahasa & Komunikasi] (2026-09-30) Seluruh respon chat dan laporan progres wajib menggunakan Bahasa Indonesia.
