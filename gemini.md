# Justice King v2.0 — Aturan Proyek (Antigravity)

File ini hanya memuat **aturan inti untuk coding agent** agar ringkas dan tidak mendekati batas 24 KB Antigravity.

## Pemisahan File (Jangan Digabung Lagi)
- **Memori runtime Justice King**: [`data/memory.md`](data/memory.md) (`config.MEMORY_FILE`, masuk `.gitignore`). Jangan pernah menyimpan memori runtime atau data kontak pribadi di `GEMINI.md`.
- **Detail arsitektur & pemetaan per-aplikasi**: [`docs/architecture.md`](docs/architecture.md) — baca file ini sebelum mengubah alur **WhatsApp**, **Dikte/Emoji**, **Aksi Menu Pesan WA**, **File Explorer**, **Canva**, **Desktop Launcher**, **STT/VAD**, atau **OCR/Phonetic Matcher**.

## Aturan Komunikasi & UX
- Seluruh respons, penjelasan, dan laporan menggunakan **Bahasa Indonesia**.
- Gaya penjelasan ke pengguna: **rinci, simpel, pakai bahasa yang mudah dimengerti, dan akurat** (bedakan dengan jelas mana yang benar-benar diubah vs hanya dipindahkan/dirapikan).
- Justice King menampilkan `"Selesai."` **secara visual saja** di 1 Liquid Glass pill (`<= 32` karakter, tanpa pill transkrip kedua, tanpa TTS `"Selesai."`). Jawaban di luar kemampuan: `"Tidak bisa."`. Suara video/narasi (`ignored: true`): diam 100%.
- Kalimat konfirmasi **wajib memakai `"Ya atau batal?"`** (dilarang memakai garis miring `"Ya/batal"` yang membuat TTS berhenti canggung), tetap dibacakan lewat TTS (`shouldSpeakReply()`), dan dikenali via `parseConfirmationReply()` yang toleran typo Whisper ID+EN secara *fail-closed* (unsur penolakan campuran seperti `"ya batal"` selalu dianggap **BATAL**).
- Living Buddy (`50×50 px` amber-peach + kursor hitam solid `24×24 px`) tetap diam di tengah atas dekat kamera untuk perintah simpel (`scroll`, `buka/tutup/kecilkan/perbesar app`, `shortcut`, `play/pause`); hanya terbang untuk `ketik`/`tulis`/`search` atau klik target spesifik.

## Invarian Teknis & Keamanan
- **Zero Cloud LLM Policy**: Dilarang memanggil **Gemini Cloud LLM** atau API berbayar. Hanya eksekusi lokal (`core/grammar.js`, `core/thinker.js`, `Windows.Media.Ocr`, UIA) dan **Groq Free Tier `$0`** (`whisper-large-v3-turbo`/`whisper-large-v3`, `openai/gpt-oss-20b`).
- **Zero-Leak**: Dilarang hardcode API key/token; rahasia hanya di `.env`. Folder `data/` (termasuk `data/memory.md` dan `data/wa_contacts.json`) wajib tetap di `.gitignore`. Cek `git diff --cached` sebelum commit/push.
- **SafetyGate & Fail-Closed (`core/safety.js`)**: Blokir shell berbahaya & `Ctrl+Alt+Del`, wajib konfirmasi untuk aksi berisiko (`kirim/send`, `hapus/delete`, `bayar/pay`, `transfer`, `password/sandi`, `Win+L`, `Win+R`, `Alt+F4`), sanitasi Unicode `Cf`, jangan pernah klik buta di tengah layar, dan selalu verifikasi fokus/header nyata (termasuk `AttachThreadInput` dan `Esc 2×` kill-switch).
- **Target Hardware**: Intel N100 (RAM 7.7 GB, skala layar Windows 150% / 144 DPI: `1920×1200` fisik / `1280×752` CSS) — hindari LLM lokal berat dan selalu konversi koordinat fisik → CSS DIP.
- **Keamanan Parsing JSON Lokal (UTF-8 BOM)**: Selalu hapus `\uFEFF` (`.replace(/^\uFEFF/, '')`) sebelum `JSON.parse()` saat membaca file JSON di `data/` agar file hasil ekspor PowerShell tidak gagal diam-diam (`0` data).
- **File Terkunci Proses MCP Aktif**: Bila `core/mcpServer.js` terkunci error Windows (`user-mapped section open`) oleh host MCP IDE, jangan hentikan paksa proses IDE — tunda perubahan file tersebut dan laporkan secara jelas.

## Standar Pengujian
- Jalankan `npm test` untuk perubahan logika.
- **Auto-Launch Setelah Perubahan**: Setiap kali selesai melakukan perubahan kode/fitur pada Justice King, **selalu jalankan ulang Justice King (`npm start` / `electron .` di latar belakang)** dan biarkan tetap hidup agar pengguna bisa langsung mencoba hasilnya. Jika nanti proses tersebut berhenti normal (exit code `0`) karena ditutup pengguna, **jangan** menyalakannya ulang tanpa diminta.
- Untuk verifikasi fitur UI/WhatsApp Justice King, jalankan aplikasi asli (`electron .`) dan biarkan kursor Justice King sendiri yang menguji langsung (bukan hanya tes mock). Uji WA diutamakan di `@redii_rm (You)` dan **dilarang mengirim pesan** ke chat lain.
