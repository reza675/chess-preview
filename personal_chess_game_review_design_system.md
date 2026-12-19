# Design System & Visual Direction: Personal Chess Game Review

## 1. Filosofi & Identitas Visual

* **Aesthetic Direction:** *Tactile Dark Analysis Studio* — terinspirasi dari ruang analisis turnamen catur modern dan perangkat keras audio analog yang presisi.

* **Prinsip Utama:**

  * **Fokus Tanpa Distraksi:** Papan catur dan *Eval Bar* adalah pusat gravitasi visual (60–65% area layar desktop). Semua elemen UI lainnya memakai kontras rendah agar mata tidak cepat lelah saat membedah 50+ langkah.

  * **Data Padat, Bukan Kosong Melompong:** Hindari *hero section* besar, ilustrasi dekoratif, atau ruang kosong berlebihan. Begitu web dibuka, pengguna langsung berhadapan dengan fungsionalitas inti (pilih game atau tempel PGN).

  * **Sinyal Warna yang Konsisten:** Warna cerah hanya muncul sebagai indikator evaluasi catur (hijau untuk langkah terbaik, kuning untuk *inaccuracy*, oranye untuk *mistake*, merah untuk *blunder*) dan *Eval Bar*.

## 2. Palet Warna & CSS Design Tokens

Gunakan tema gelap berbasis *warm slate / obsidian* (bukan hitam pekat `#000000` yang menyilaukan saat dipasangkan dengan petak papan terang).

```
:root {
  /* Surface & Backgrounds */
  --bg-canvas: #141517;          /* Latar utama aplikasi */
  --bg-surface: #1d1f23;         /* Kartu panel kanan, modal, daftar game */
  --bg-surface-elevated: #26292f;/* Baris aktif, hover state, input field */
  --border-subtle: #2e323a;      /* Garis pemisah tipis 1px */
  --border-strong: #3f444f;      /* Border fokus input & kontrol aktif */

  /* Typography */
  --text-primary: #f1f3f5;       /* Judul, nama pemain, skor evaluasi utama */
  --text-secondary: #9aa1ad;     /* Metadata game, tanggal, label sekunder */
  --text-muted: #636b78;         /* Nomor langkah (1., 2., ...), placeholder */

  /* Chessboard Squares (Muted Olive-Slate - Nyaman untuk sesi lama) */
  --board-light: #d8d9d2;
  --board-dark: #5e7363;
  --board-highlight-from: rgba(245, 197, 66, 0.35);
  --board-highlight-to: rgba(245, 197, 66, 0.55);

  /* Eval Bar */
  --eval-white: #ebede8;
  --eval-black: #232529;

  /* Move Classification Tokens */
  --move-book: #a88865;
  --move-best: #22c55e;
  --move-excellent: #4ade80;
  --move-good: #86efac;
  --move-inaccuracy: #eab308;
  --move-mistake: #f97316;
  --move-blunder: #ef4444;

  /* Primary Action */
  --accent-primary: #3b82f6;
  --accent-primary-hover: #2563eb;
}

```

## 3. Tipografi

Kombinasikan font sans-serif geometris yang bersih untuk antarmuka dengan font monospace sejati untuk notasi langkah, skor evaluasi, dan rating.

* **UI & Heading Font:** `'Plus Jakarta Sans'`, `'Inter'`, `system-ui, sans-serif`

* **Chess Notation, Eval Score & Rating Font:** `'JetBrains Mono'`, `'Fira Code'`, `monospace` (wajib mengaktifkan `font-variant-numeric: tabular-nums` agar angka eval dan kolom notasi Putih/Hitam sejajar vertikal dengan presisi).

| Peran Teks | Ukuran | Ketebalan | Catatan Styling | 
| ----- | ----- | ----- | ----- | 
| **Judul Aplikasi / Header** | `18px` (`1.125rem`) | `600` | Compact di top-bar (`height: 52px`), tanpa banner besar. | 
| **Nama Pemain & Rating** | `14px` (`0.875rem`) | `600` | Rating menggunakan font monospace di dalam pill kecil. | 
| **Notasi Langkah (`Nf3`, `O-O`)** | `13px` (`0.8125rem`) | `500` | Monospace dengan `tabular-nums`, *line-height* `1.4`. | 
| **Skor Eval (`+1.4`, `M3`)** | `12px` (`0.75rem`) | `700` | Monospace, kontras tinggi terhadap latar bar putih/hitam. | 
| **Akurasi Akhir (`84.2%`)** | `24px` (`1.5rem`) | `700` | Monospace dengan `tabular-nums`. | 

## 4. Arsitektur Tata Letak (Layout & Spacing)

### A. Halaman Importer (Initial State)

* Tata letak terpusat dengan lebar maksimal `760px` (`padding: 24px`).

* **Top Section:** Input *username* Chess.com + tombol **Cari Game** berdampingan dengan tab **Paste PGN**.

* **Game List:** Daftar baris padat (*compact rows*, tinggi `56px` per baris) yang langsung menampilkan hasil (`W`/`L`/`D` badge kiri `4px`), nama lawan + rating, *time control*, tanggal, dan tombol aksi **Review**.

### B. Halaman Review Board (Workspace Utama)

Menggunakan grid 2 kolom setinggi viewport (`100vh - 52px`, tanpa scroll halaman utama di desktop):

* **Kolom Kiri — Arena Analisis (`flex: 1`, terpusat):**

  * **Player Bar Atas (Lawan):** Avatar/inisial, nama, rating, dan materi bidak yang ditangkap.

  * **Board Container:**

    * Sisi paling kiri: **Vertical Eval Bar** (lebar `24px`, `border-radius: 4px`, transisi tinggi `300ms ease-out`).

    * Tengah: **Papan Catur** (ukuran `min(72vh, 640px)`, rasio `1:1`, sudut sedikit membulat `6px`).

    * Panah *Best Move* menggunakan warna `--move-best` dengan opasitas `0.85` dan ketebalan proporsional.

  * **Player Bar Bawah (Pengguna):** Identik dengan bar atas + indikator warna bidak.

* **Kolom Kanan — Panel Data & Kontrol (lebar tetap `380px`–`420px`, latar `--bg-surface`, border kiri `1px solid --border-subtle`):**

  1. **Header Ringkasan & Akurasi (`height: auto`, `padding: 16px`):** Menampilkan skor Akurasi Putih vs Hitam secara berdampingan dan ringkasan jumlah `Best`, `Inaccuracy`, `Mistake`, `Blunder`.

  2. **Grafik Evaluasi (`height: 110px`):** Area chart tanpa grid berlebihan; garis tengah `0.0` tipis sebagai patokan imbang, disertai indikator vertikal posisi langkah aktif.

  3. **Banner Kontekstual / Retry Mode:** Muncul dinamis tepat di atas daftar langkah saat pengguna berada pada langkah `Mistake` atau `Blunder` (berisi tombol **"Coba Ulang Langkah Ini"** dan detail penurunan Win%).

  4. **Daftar Notasi Langkah (`flex: 1`, `overflow-y: auto`):** Grid 3 kolom (`No. | Langkah Putih | Langkah Hitam`). Langkah aktif memiliki latar `--bg-surface-elevated` dan border kiri `2px solid --accent-primary`.

  5. **Control Bar Bawah (`height: 52px`, `border-top: 1px solid --border-subtle`):** Tombol navigasi (`|<`, `<`, `>`, `>|`), **Flip Board**, **Kembali ke Game** (saat mode eksplorasi aktif), dan **Pengaturan Kedalaman (Depth)**.

* **Responsivitas Mobile (`< 900px`):**

  * Tata letak berubah menjadi tumpukan vertikal tunggal: Papan Catur + Eval Bar horizontal tipis di atas papan -> Control Bar -> Daftar Langkah horizontal/ringkas -> Grafik & Ringkasan Akurasi.

## 5. Aturan Interaksi & Anti-Slop Checklist

Untuk memastikan aplikasi terasa seperti alat analisis profesional dan bukan prototipe generik:

1. **Zero Dead Controls:** Setiap tombol, ikon, tab, dan titik grafik wajib memiliki fungsi nyata. Jangan menampilkan tombol berbagi sosial, menu profil palsu, atau ikon dekoratif yang tidak bisa diklik.

2. **Feedback Keadaan (State Feedback):**

   * Saat Stockfish menganalisis, tampilkan progres deterministik (`Langkah 18/64 • Depth 15`) dengan tombol batal yang langsung merespons.

   * Saat *Retry Mode* aktif, ubah warna border papan menjadi `--move-mistake` atau `--accent-primary` sebagai penanda visual bahwa pengguna sedang dalam mode latihan.

3. **Konsistensi Radius & Bayangan:** Gunakan `border-radius` kecil dan konsisten (`4px` untuk badge/tombol, `6px` untuk papan, `8px` untuk panel/modal). Hindari efek *glassmorphism* berlebihan, *drop-shadow* tebal, atau gradasi pelangi.

4. **Aksesibilitas Keyboard:** Pastikan fokus keyboard tidak terjebak di elemen tertentu sehingga tombol panah kiri/kanan selalu langsung menggerakkan bidak kapan saja.