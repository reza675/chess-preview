# Product Requirements Document (PRD): Personal Chess Game Review

## 1. Ringkasan Produk
**Nama Proyek:** Local Chess Review (dapat diubah sesuai selera)  
**Tipe Produk:** Aplikasi Web *Client-Side* (Zero Backend)  
**Tujuan Utama:** Menyediakan alat analisis dan ulasan pertandingan catur (*Game Review*) untuk penggunaan pribadi dengan fungsionalitas inti setara fitur berbayar Chess.com—tanpa batas kuota harian, tanpa biaya server, dan berjalan 100% di browser.

**Target Pengguna:** Pemain catur individu (pemakaian pribadi) yang ingin meninjau ulang pertandingan Chess.com atau file PGN secara cepat untuk menemukan kesalahan (*inaccuracy, mistake, blunder*) dan melatih posisi yang salah.

---

## 2. Batasan Ruang Lingkup (Scope & Non-Goals)
Agar proses pengembangan tetap fokus, cepat, dan ringan:

* **In-Scope:**
  * Tarik riwayat pertandingan otomatis dari Chess.com Public API menggunakan *username*.
  * Input manual melalui tempel teks PGN (*Paste PGN*).
  * Evaluasi penuh setiap langkah menggunakan Stockfish WebAssembly di dalam Web Worker.
  * Klasifikasi langkah otomatis, grafik evaluasi, *eval bar*, panah *best move*, dan skor akurasi.
  * Mode latihan ulang langkah salah (*Retry Mistake/Blunder*).
  * Penyimpanan riwayat hasil analisis secara lokal di `localStorage` / `IndexedDB`.
* **Out of Scope (Jangan Dibangun):**
  * Backend server, database cloud, atau sistem autentikasi/login akun.
  * Model Machine Learning / Deep Learning kustom.
  * Fitur bermain catur online melawan orang lain (*multiplayer*).
  * Monetisasi, paywall, atau sistem langganan.

---

## 3. Arsitektur & Tech Stack
Semua komputasi dilakukan di sisi klien (*browser*) agar biaya operasional nol dan mudah dijalankan di `localhost` maupun di-host statis (Vercel/GitHub Pages).

| Komponen | Pilihan Teknologi | Alasan |
| :--- | :--- | :--- |
| **Framework Frontend** | Vite + React + TypeScript | Cepat di-build, *type-safe* untuk logika catur & UCI parser. |
| **Styling** | Tailwind CSS | Efisien untuk tata letak responsif dan tema gelap (*dark mode*). |
| **Logika Catur** | `chess.js` | Parsing PGN, validasi langkah legal, dan ekstraksi FEN per langkah. |
| **UI Papan Catur** | `react-chessboard` | Mendukung *drag-and-drop*, *custom square highlight*, dan panah (*arrows*). |
| **Chess Engine** | `stockfish.js` / `stockfish.wasm` (single-threaded) | Berjalan di Web Worker tanpa butuh konfigurasi header server `COOP/COEP`. |
| **Grafik Evaluasi** | `recharts` | Ringan untuk grafik area/garis interaktif dengan klik per titik langkah. |
| **Penyimpanan Lokal** | `localStorage` atau `IndexedDB` (`idb-keyval`) | Cache hasil analisis agar tidak perlu menganalisis ulang game yang sama. |

---

## 4. Fitur Utama & Spesifikasi Fungsional

### F1. Import Pertandingan (Game Fetcher)
* **Via Username Chess.com:**
  * Input teks `username` (simpan *username* terakhir di `localStorage` agar tidak perlu mengetik ulang).
  * Ambil daftar arsip bulanan dari: `GET https://api.chess.com/pub/player/{username}/games/archives`.
  * Ambil daftar game dari arsip bulan terbaru (dan sediakan *dropdown* untuk memilih bulan sebelumnya).
  * Tampilkan daftar pertandingan dalam bentuk kartu/tabel ringkas: Nama Putih vs Hitam + Rating, *Time Control* (Bullet/Blitz/Rapid), Hasil (`Win / Loss / Draw` dari sudut pandang *username*), Tanggal, dan tombol **Review**.
* **Via Manual PGN:**
  * Tab/modal khusus dengan `<textarea>` untuk menempel teks PGN bebas + tombol **Analyze PGN**.
  * Validasi PGN menggunakan `chess.js`; tampilkan pesan error yang jelas jika format PGN tidak valid.

### F2. Engine Analisis (Stockfish Web Worker)
* Stockfish harus berjalan di **Web Worker terpisah** agar UI tidak *freeze* saat menganalisis.
* Pengaturan kedalaman (*depth*) yang bisa dipilih pengguna sebelum/saat analisis:
  * **Cepat:** Depth 12 (default untuk review kilat)
  * **Standar:** Depth 15
  * **Mendalam:** Depth 18
* Tampilkan *progress bar* analisis real-time (contoh: `Menganalisis langkah 14 / 68...`) dan tombol **Batal (Cancel)**.
* **Aturan Normalisasi Skor (Penting):**
  * Protokol UCI Stockfish selalu melaporkan `score cp` dan `score mate` dari **sudut pandang pihak yang sedang mendapat giliran melangkah (*side-to-move*)**.
  * Parser wajib menormalisasi semua skor ke **sudut pandang Putih** (positif = Putih unggul, negatif = Hitam unggul) sebelum disimpan dan dirender ke Eval Bar serta Grafik.

### F3. Klasifikasi Langkah & Perhitungan Akurasi
Setiap langkah dalam pertandingan dibandingkan antara kondisi **sebelum langkah** ($FEN_{n-1}$) dan **sesudah langkah** ($FEN_n$) menggunakan formula di Bagian 5.

* **Kategori Label & Warna Badge:**
  * `Book` (Cokelat/Abu): Cocok dengan langkah pembukaan standar (opsional via JSON ECO openings, atau 4–6 langkah awal yang eval-nya stabil).
  * `Best` (Hijau terang): Langkah pemain sama persis dengan `bestmove` nomor 1 Stockfish, atau $\Delta\text{Win\%} \le 0$.
  * `Excellent` (Hijau): $0 < \Delta\text{Win\%} \le 2.5$.
  * `Good` (Hijau pucat): $2.5 < \Delta\text{Win\%} \le 5$.
  * `Inaccuracy` (Kuning, `?!`): $5 < \Delta\text{Win\%} \le 10$.
  * `Mistake` (Oranye, `?`): $10 < \Delta\text{Win\%} \le 20$.
  * `Blunder` (Merah, `??`): $\Delta\text{Win\%} > 20$.
* **Ringkasan Pertandingan (Match Summary):**
  * Skor Akurasi total Putih (%) dan Hitam (%).
  * Jumlah masing-masing kategori (`Best`, `Inaccuracy`, `Mistake`, `Blunder`) untuk kedua sisi.

### F4. Antarmuka Review Interaktif (Review Board)
Tata letak desktop 2 kolom (kiri: papan + eval bar, kanan: panel review), responsif menumpuk vertikal di mobile:

* **Vertical Eval Bar:** Di sisi kiri papan; animasi transisi halus antara area putih dan hitam. Menampilkan nilai angka (misal `+1.4`, `-3.2`, atau `M3`).
* **Papan Catur Interaktif:**
  * Orientasi papan otomatis menghadap warna bidak yang dimainkan *username* (dengan tombol manual **Flip Board**).
  * *Highlight* kotak asal dan tujuan langkah terakhir.
  * **Panah Best Move:** Gambar panah hijau untuk langkah terbaik rekomendasi Stockfish pada posisi sebelum langkah pemain (terutama saat langkah pemain bukan `Best`).
  * Badge ikon kecil di sudut kotak tujuan bidak sesuai klasifikasi (`??`, `?`, `?!`, `★`).
* **Grafik Evaluasi (Advantage Graph):**
  * Grafik area di bagian atas panel kanan yang memplot keunggulan Putih vs Hitam sepanjang pertandingan.
  * Klik pada titik mana pun di grafik akan langsung melompatkan papan ke langkah tersebut.
* **Daftar Notasi Langkah (Move List):**
  * Menampilkan pasangan langkah (`1. e4 e5`, dst.) lengkap dengan warna indikator klasifikasi.
  * Klik langkah mana pun untuk berpindah posisi, disertai dukungan penuh navigasi keyboard (`ArrowLeft`, `ArrowRight`, `ArrowUp`/`Home`, `ArrowDown`/`End`).
* **Mode Eksplorasi Bebas:** Pengguna bisa menggeser bidak secara bebas di papan pada posisi mana pun untuk menguji variasi alternatif (*what-if*), dengan evaluasi Stockfish *live* di bar samping, lalu klik tombol **Kembali ke Game** untuk pulang ke garis utama.

### F5. Mode Latihan Ulang (*Retry Blunder / Mistake*)
* Pada langkah yang terdeteksi sebagai `Mistake` atau `Blunder`, munculkan tombol **"Coba Ulang Langkah Ini"**.
* Saat diklik:
  * Papan mundur ke posisi tepat sebelum kesalahan terjadi.
  * Panah *Best Move* disembunyikan sementara.
  * Pengguna mencoba menggerakkan bidak sendiri di papan.
  * Jika langkah yang dicoba cocok dengan *Best Move* (atau penurunan $\text{Win\%} \le 3\%$), tampilkan umpan balik sukses (**"Tepat!"**). Jika masih buruk, beri kesempatan mencoba lagi atau tombol **"Lihat Jawaban"**.

### F6. Opsional (Phase 2) — Tombol Penjelasan AI Coach
* Sediakan satu tombol opsional **"Jelaskan Langkah Ini"** yang mengirim payload ringkas (`FEN`, langkah pemain, `bestmove` Stockfish, perubahan skor) ke endpoint *OpenAI-compatible* yang bisa diatur di halaman Settings (Base URL, API Key, Model Name—disimpan lokal di `localStorage`).
* Jika pengguna tidak mengisi pengaturan API, fitur ini tersembunyi/nonaktif sehingga aplikasi inti tetap berjalan 100% lokal tanpa ketergantungan eksternal.

---

## 5. Spesifikasi Matematika & Algoritma Evaluasi
Gunakan konstanta standar terbuka (basis Lichess/Chess.com) berikut agar hasil klasifikasi akurat dan konsisten:

```typescript
// 1. Konversi Centipawn (perspektif Putih) ke Win Probability Putih (0 - 100)
export function cpToWinPercent(cp: number): number {
  const clampedCp = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clampedCp)) - 1);
}

// Untuk posisi Mate (mateIn > 0 berarti Putih memaksa skakmat, < 0 Hitam memaksa skakmat)
export function mateToWinPercent(mateIn: number): number {
  return mateIn > 0 ? 100 : 0;
}

// 2. Hitung penurunan Win% dari sudut pandang pemain yang baru melangkah
export function getWinPercentLoss(
  winBeforeWhite: number,
  winAfterWhite: number,
  moverColor: 'w' | 'b'
): number {
  const before = moverColor === 'w' ? winBeforeWhite : 100 - winBeforeWhite;
  const after = moverColor === 'w' ? winAfterWhite : 100 - winAfterWhite;
  return Math.max(0, before - after);
}

// 3. Hitung Skor Akurasi per langkah (0 - 100)
export function moveAccuracy(winPercentLoss: number): number {
  const raw = 103.1668 * Math.exp(-0.04354 * winPercentLoss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}
```

---

## 6. Struktur Data & Organisasi Folder

```text
src/
├── components/
│   ├── GameImporter.tsx      # Input username Chess.com, daftar game, tab paste PGN
│   ├── ReviewBoard.tsx       # Papan catur, Eval Bar, panah best move, kontrol navigasi
│   ├── EvalGraph.tsx         # Grafik evaluasi interaktif (Recharts)
│   ├── MoveList.tsx          # Tabel notasi langkah dengan badge klasifikasi
│   ├── SummaryPanel.tsx      # Skor akurasi & total blunder/mistake/best
│   └── RetryModalBanner.tsx  # UI status saat mode "Coba Ulang Blunder" aktif
├── engine/
│   ├── stockfishWorker.ts    # Wrapper komunikasi UCI dengan Web Worker Stockfish
│   ├── analyzer.ts           # Orkestrasi loop FEN, kalkulasi Win%, klasifikasi, akurasi
│   └── math.ts               # Fungsi cpToWinPercent, moveAccuracy, classifier
├── services/
│   ├── chessComApi.ts        # Fetch archives & daftar game Chess.com
│   └── storage.ts            # Cache hasil analisis ke localStorage / IndexedDB
├── types/
│   └── chess.ts              # Interface AnalyzedGame, AnalyzedMove, MoveClassification
└── App.tsx
```

**Skema Data Inti (`AnalyzedMove`):**
```typescript
export type MoveClassification =
  | 'book'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface AnalyzedMove {
  ply: number;               // Nomor setengah-langkah (1, 2, 3, ...)
  san: string;               // Notasi langkah (mis. "Nf3", "O-O")
  uci: string;               // Format UCI (mis. "g1f3")
  fenBefore: string;
  fenAfter: string;
  color: 'w' | 'b';
  evalBeforeCp: number | null;
  evalAfterCp: number | null;
  mateBefore: number | null;
  mateAfter: number | null;
  bestMoveUci: string;       // Saran langkah terbaik Stockfish pada fenBefore
  winPercentAfter: number;   // Perspektif Putih (0-100)
  winPercentLoss: number;    // Penurunan Win% pemain yang melangkah
  accuracy: number;          // Skor akurasi langkah ini (0-100)
  classification: MoveClassification;
}
```

---

## 7. Rencana Implementasi Bertahap (Milestones)

1. **Milestone 1 — Scaffolding & Game Viewer:**
   * Inisialisasi proyek Vite + React + TypeScript + Tailwind.
   * Implementasi `chessComApi.ts` dan input PGN manual.
   * Tampilkan papan catur dengan `react-chessboard` + navigasi langkah (tombol & keyboard).
2. **Milestone 2 — Integrasi Stockfish Web Worker:**
   * Tempatkan aset Stockfish WASM single-threaded di `public/stockfish/`.
   * Bangun `stockfishWorker.ts` dengan antrean perintah UCI (`uci`, `isready`, `position fen`, `go depth N`) serta normalisasi skor perspektif Putih.
   * Implementasikan `analyzer.ts` dengan progress callback dan fitur pembatalan.
3. **Milestone 3 — UI Game Review Lengkap:**
   * Pasang Eval Bar vertikal, Grafik Evaluasi interaktif, panah *Best Move*, badge klasifikasi di Move List, dan Summary Panel (skor akurasi).
   * Tambahkan caching hasil analisis di `IndexedDB` / `localStorage`.
4. **Milestone 4 — Interaktivitas & Polish:**
   * Implementasikan mode **Coba Ulang Blunder (*Retry Mode*)**.
   * Implementasikan mode eksplorasi langkah bebas (*what-if*) dengan *live engine evaluation*.
   * *(Opsional)* Tambahkan pengaturan endpoint AI Coach di menu Settings.

---

## 8. Kriteria Penerimaan (Acceptance Criteria)
* Pengguna dapat mengetik *username* Chess.com valid dan melihat daftar game bulan terakhir dalam waktu < 3 detik.
* Menempel PGN standar yang valid dapat langsung dianalisis tanpa error.
* Analisis game 40 langkah (80 ply) pada *Depth 12* berjalan mulus di Web Worker tanpa membuat UI/scrolling macet.
* Skor evaluasi konsisten dari perspektif Putih (tidak berbalik tanda `+`/`-` setiap pergantian giliran).
* Mengklik langkah di daftar notasi atau titik di grafik langsung menyinkronkan posisi papan, Eval Bar, dan panah *Best Move*.
* Game yang sudah selesai dianalisis dan dibuka ulang langsung dimuat instan dari cache lokal tanpa menghitung ulang.