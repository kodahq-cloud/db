# Panduan Rebranding & Desain: Koda DB

Dokumen spesifikasi teknis dan visual untuk implementasi desain **Koda DB** (sebelumnya *dhub*) di bawah ekosistem **Koda** (`kodahq.cloud`).

---

## 1. Ringkasan Rebranding

| Atribut | Sebelum (Legacy) | Sesudah (Rebranded) |
| :--- | :--- | :--- |
| **Nama Produk** | dhub | **Koda DB** |
| **Entitas Induk** | - | **Koda** (`kodahq.cloud`) |
| **Posisi Produk** | Database Client / Viewer | *Unified Database Studio for Cloud & Local Clusters* |
| **Domain Akses** | `dhub.local` / `dhub.io` | `db.kodahq.cloud` |
| **CLI Command** | `dhub ...` | `koda db ...` |
| **Tone of Voice** | Utilitarian, teknis mentah | Presisi, cepat, modern, aman (*production-ready*) |

---

## 2. Palet Warna (Color System)

Koda DB menggunakan palet berbasis *dark theme* dengan aksen **Emerald Teal** yang melambangkan keandalan data, efisiensi query, dan status koneksi yang aktif.

### 2.1 Warna Utama (Brand & Accent)
- **Primary Accent (DB Emerald):** `#10B981`
  - Digunakan untuk: CTA utama, status aktif, koneksi berhasil, icon brand, active tabs.
- **Accent Hover:** `#059669`
- **Accent Soft (Tints/Background Badge):** `rgba(16, 185, 129, 0.12)`
- **Accent Subtle Border:** `rgba(16, 185, 129, 0.35)`

### 2.2 Skema Netral (Background, Surface & Border)
- **Canvas Base (App Background):** `#0A0F1D`
- **Surface Elevation 1 (Sidebar / Toolbar):** `#111827`
- **Surface Elevation 2 (Cards, Data Grids, Modals):** `#1A2234`
- **Border Default:** `#242E42`
- **Border Focus / Interactive:** `#374151`

### 2.3 Tipografi & Teks
- **Text Primary (High Contrast):** `#F9FAFB`
- **Text Secondary (Labels, Column Headers):** `#9CA3AF`
- **Text Muted (Placeholders, Null indicators):** `#6B7280`

### 2.4 Token Status Query & Data
- **Success / Valid:** `#10B981` (Query executed, transaction committed)
- **Warning / Uncommitted:** `#F59E0B` (Dirty state, long-running query)
- **Error / Aborted:** `#EF4444` (Syntax error, connection drop)
- **Info / Metadata:** `#38BDF8` (Indexes, Foreign Keys, Schema info)

---

## 3. Tipografi (Typography)

Sistem font memisahkan secara tegas antara antarmuka navigasi dan manipulasi teks kode/query.

### 3.1 Font Family
```css
/* UI, Menu, Dialog, & Meta */
--font-ui: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;

/* SQL Editor, Grid Cell Values, Data Inspector, & Logs */
--font-mono: "JetBrains Mono", "Fira Code", monospace;
```

### 3.2 Penerapan Font & Ukuran

| Elemen | Font Family | Size | Weight | Line Height |
| :--- | :--- | :--- | :--- | :--- |
| **Modal / Page Header** | `--font-ui` | `20px` | `600` (SemiBold) | `1.4` |
| **Sidebar Table / Tree Item** | `--font-ui` | `13px` | `500` (Medium) | `1.5` |
| **Grid Column Header** | `--font-ui` | `12px` | `600` (SemiBold) | `1.2` |
| **SQL Editor Text** | `--font-mono` | `14px` | `400` / `500` | `1.6` |
| **Table Cell Data** | `--font-mono` | `13px` | `400` (Regular) | `1.4` |
| **Status Bar & Execution Time** | `--font-mono` | `11px` | `500` (Medium) | `1.2` |

---

## 4. Logo & Aset Grafis (Visual Assets)

### 4.1 Konstruksi Simbol Logo
- **Bentuk Utama:** Tiga lapis silinder database geometris (*stacked database disk*).
- **Aksen Kode:** Di sisi kanan bawah silinder terdapat kurung siku kode `</>` dengan warna `#10B981`.
- **Rasio Padding:** Jarak bebas aman (safe-zone) minimum di sekitar logo adalah $0.5 \times$ lebar logo.

### 4.2 Wordmark Format
```
[ Icon ]  Koda DB
```
- **"Koda"**: Warna `#FFFFFF`, Font Inter SemiBold (`600`).
- **"DB"**: Warna `#10B981`, Font Inter Bold (`700`).
- **Favicon & Desktop App Icon:** Menampilkan silinder database dengan sudut membulat (*squircle*) berlatar `#0A0F1D`.

---

## 5. Komponen UI & Styling Spesifik

### 5.1 Tombol Eksekusi (Run Query CTA)
```css
.btn-run-query {
  background-color: #10B981;
  color: #0A0F1D;
  font-family: var(--font-ui);
  font-size: 13px;
  font-weight: 600;
  border-radius: 6px;
  padding: 8px 16px;
  border: none;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.btn-run-query:hover {
  background-color: #059669;
}
```

### 5.2 Status Badge Koneksi
```html
<span class="koda-db-badge connected">
  <span class="dot"></span> postgresql://prod-cluster
</span>
```
```css
.koda-db-badge.connected {
  background: rgba(16, 185, 129, 0.12);
  color: #10B981;
  border: 1px solid rgba(16, 185, 129, 0.3);
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.koda-db-badge .dot {
  width: 6px;
  height: 6px;
  background-color: #10B981;
  border-radius: 50%;
}
```

### 5.3 Data Grid (Tabel Hasil Query)
- **Baris Ganjil/Genap:** Zebra-striping halus (`#111827` dan `#141C2E`).
- **Border Cell:** `1px solid #1F2937`.
- **Null Value Treatment:** Teks warna `#6B7280` dengan styling miring (*italic*) dan font-size $12\text{px}$.

---

## 6. Checklist Migrasi dari `dhub` ke `Koda DB`

- [ ] Ganti string `"dhub"` menjadi `"Koda DB"` pada `package.json`, binary metadata, dan window title.
- [ ] Ubah default URL endpoint cloud menjadi `db.kodahq.cloud`.
- [ ] Update file aset `favicon.ico`, `logo.svg`, dan splash screen desktop app.
- [ ] Terapkan font `Inter` untuk seluruh shell aplikasi dan `JetBrains Mono` untuk area SQL/Editor.
- [ ] Sesuaikan warna tema default aplikasi ke palet `#10B981` (DB Emerald) & `#0A0F1D` (Dark Canvas).
- [ ] Perbarui dokumentasi dan referensi perintah CLI dari `dhub connect` menjadi `koda db connect`.