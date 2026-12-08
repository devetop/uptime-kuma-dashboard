# AGENTS.md

## Stack
- TypeScript strict di backend & frontend
- Backend: Express 5 + TypeScript (Node.js)
- Frontend: React 19 + Vite 6 + TypeScript + Tailwind CSS 4
- Tipe domain bersama: `shared/index.ts` (satu-satunya sumber kebenaran)
- Data Domain dibaca dari tabel `domain_expiry`: `domain` dan `expiry`; `days_left` dihitung oleh query. Tabel tetap read-only.

## Database (Uptime Kuma)
- Schema: monitor, heartbeat, stat_minutely
- Koneksi via env var: DB_TYPE, DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS (mariadb/mysql) atau DB_PATH (sqlite)
- Proyek ini READ-ONLY terhadap DB — jangan pernah ubah data, schema, atau index.
- Kredensial DB **jangan pernah** dihardcode ke dalam image

## Kontrak API & Tipe Bersama
- Semua tipe domain (`DownMonitor`, `QuickStats`, `DownMonitorsResponse`, `SslExpiredItem`, `SslExpiredResponse`, `DomainExpiredItem`, `DomainExpiredResponse`) ada di `shared/index.ts`; server dan frontend mengimpornya via `@shared/index.ts`. Jangan menduplikasi bentuk response.
- Tiga endpoint: `GET /api/down-monitors` mengembalikan `{ total, data, stats }`; `total` = panjang `data`, `stats` = agregat cepat per status monitor. `GET /api/ssl-expired` mengembalikan `{ total, data, active_tls_monitored }`; `total` = panjang `data` (hanya sertifikat yang kedaluwarsa ≤ 21 hari), sedangkan `active_tls_monitored` = jumlah seluruh fleet TLS aktif (di luar filter 21 hari). `GET /api/domain-expired` mengembalikan `{ total, data, active_domains_monitored }`; `total` = panjang `data` (domain kedaluwarsa ≤ 21 hari), `active_domains_monitored` = `COUNT(DISTINCT domain)` seluruh tabel `domain_expiry` (di luar filter 21 hari).
- `QuickStats` (`up`, `down`, `pending`, `maintenance`, `unknown`, `pause`, `active`) dihitung `QUICK_STATS_SQL` di `server/src/lib/sql.ts`: status heartbeat `1=up, 0=down, 2=pending, 3=maintenance`, selain itu `unknown`; `active` dipropagasi dari parent ke child lewat recursive CTE (child non-aktif bila parent non-aktif).
- `QUICK_STATS_SQL` dan `DOWN_MONITORS_SQL` harus portabel untuk MySQL/MariaDB dan SQLite karena kedua bridge memakainya. `query-quick-statistic.sql` di root hanya referensi dialek MySQL, bukan query yang dijalankan server.
- Nilai mentah DB dinormalisasi di `server/src/lib/mappers.ts` (`Number(...)`, fallback `0`/`""`/`null`); jangan casting mentah ke tipe domain.
- Response di-cache **5 detik**; bila loader gagal, sajikan cache lama, error 500 hanya jika cache kosong. Setiap endpoint punya cache sendiri (`monitorsCache`, `sslCache`).
- Field baru pada response wajib ditambahkan di tiga tempat: `shared/index.ts`, guard di `frontend/src/lib/api.ts` (`isDownMonitorsResponse`, `isSslExpiredResponse`, atau `isDomainExpiredResponse`), dan `frontend/src/lib/api.test.ts`.
- Endpoint baru mengikuti pola tiga-endpoint yang ada: tipe di `shared/index.ts`, branch cache + guard `if (loader)` di `server/src/lib/app.ts`, method di **kedua** bridge, query portabel di `server/src/lib/sql.ts`, mapper defensif di `server/src/lib/mappers.ts`, `fetch*` + guard runtime di `frontend/src/lib/api.ts`, lalu hook `use*` yang di-poll.

## Domain Expiration
- Query runtime Domain ada di `server/src/lib/sql.ts`: `DOMAIN_EXPIRED_MYSQL_SQL` untuk MySQL/MariaDB dan `DOMAIN_EXPIRED_SQLITE_SQL` untuk SQLite. `query-domain-expired.sql` hanya referensi MySQL dan wajib sesuai dengan implementasi MySQL runtime.
- Query hanya memproyeksikan `domain`, `expiry`, dan `days_left`; mencakup domain yang sudah expired dan yang akan expired dalam **21 hari**, dengan `expiry IS NOT NULL`. Pertahankan predikat rentang langsung pada `de.expiry` di `WHERE`; jangan membungkus kolom itu dengan fungsi. Rumus `days_left` tetap `TIMESTAMPDIFF(DAY, NOW(), de.expiry)` (MySQL/MariaDB) / `CAST(julianday(de.expiry) - julianday('now') AS INTEGER)` (SQLite), termasuk semantik pembulatan dan waktunya.
- Urutan Domain: MySQL/MariaDB memakai `ORDER BY de.expiry ASC`; SQLite tetap `ORDER BY days_left ASC` agar tidak mengasumsikan format teks timestamp seragam. Penghapusan kolom mengurangi proyeksi; jangan mengklaim query lebih cepat tanpa pengukuran. Evaluasi perubahan urutan dengan perbandingan hasil dan EXPLAIN read-only; jangan mengubah index DB.
- Bridge wajib mengekspor `fetchDomainExpired` selain `fetchDownMonitors` + `fetchSslExpired`; `AppLoaders` kini `(loadMonitors, loadSslExpired, loadDomainExpired)`, semua opsional dengan guard `if (loader)`.
- `fetchDomainExpired` mengembalikan `{ items, activeDomainsMonitored }` (bukan array telanjang); `activeDomainsMonitored` dihitung `ACTIVE_DOMAINS_MONITORED_SQL` — query portabel tunggal `COUNT(DISTINCT de.domain) FROM domain_expiry de` (tanpa JOIN/JSON, aman untuk kedua dialek). Baris count dinormalisasi `mapActiveDomainsMonitored` (safe integer, fallback 0).
- Kontrak `DomainExpiredItem` hanya `{ domain, expiry, days_left }`, selaras dengan raw row, mapper, guard runtime, dan fixture/test. `mapDomainExpiredRows` tetap membuang baris dengan domain kosong atau expiry/days_left yang tidak dapat diparse.
- Data notifikasi (`last_expiry_notification_sent` / alias `last_deadline_sent`) sudah dikeluarkan dari proyeksi query dan alur API Domain. Jangan menambahkan kembali field, properti record `status`, atau helper `formatTimestampOrNull` tanpa kebutuhan eksplisit; kolom DB sumber tetap tidak disentuh.
- UI Domain: tabel desktop tepat tiga kolom `Domain`, `Expiration Date`, `Days Left`, dengan jumlah header sama dengan sel setiap baris; kartu mobile hanya menampilkan identitas domain, deadline, dan badge urgensi. `Notification Status`, `Last Notification`, dan fallback `No notification sent` sudah dihapus. Pencarian hanya berdasarkan `domain` (trim + case-insensitive), label `Filter by domain`, placeholder `Search domain...`; jangan menyebut atau membuat data registrar yang tidak tersedia.
- Halaman frontend: `MonitorDomainPage.tsx`, hook `useDomainExpired` (poll 5 detik), tab `NavTab = 'dashboard' | 'ssl' | 'domain'`. Badge jumlah di nav "Monitor Domain" menghitung domain `days_left <= 7` (critical), dari data asli bukan hardcode.
- Kartu **"Active Domains Monitored"** di `MonitorDomainPage.tsx` menampilkan `activeDomainsMonitored` (dari API) sebagai `totalFleet`; jangan hardcode fleet. Kartu ini **hanya** berisi label + angka + dot (`fleet={{ label: 'Active Domains Monitored' }}`); pill badge dan bar progres sudah dihapus karena menduplikasi `RiskDistribution` di bawahnya — `fleetCoverage()` tetap ada di `lib/expiry.ts` tapi jangan dipasang kembali ke kartu KPI tanpa permintaan eksplisit.

## SSL Expiration
- Query runtime SSL ada di `server/src/lib/sql.ts`: `SSL_EXPIRED_MYSQL_SQL` untuk MySQL/MariaDB dan `SSL_EXPIRED_SQLITE_SQL` untuk SQLite; keduanya wajib mempertahankan kontrak hasil dan semantik masing-masing dialek. `query-ssl-expired.sql` di root hanya referensi MySQL dan wajib disinkronkan jika implementasi MySQL berubah.
- Query membaca `monitor_tls_info.info_json` → `$.certInfo.validTo`, filter `active = 1`, mencakup sertifikat yang sudah kedaluwarsa maupun yang akan kedaluwarsa dalam **21 hari**, dan tetap `ORDER BY days_left ASC`. Pertahankan parsing tanggal, interpretasi UTC, serta rumus/pembulatan `days_left`: `TIMESTAMPDIFF(DAY, UTC_TIMESTAMP(), x.valid_dt)` (MySQL/MariaDB) / `CAST(julianday(x.valid_dt) - julianday('now') AS INTEGER)` (SQLite).
- UI SSL: tabel desktop tepat tiga kolom `Certificate / Monitor Name`, `Type`, `Valid Until`, dengan tepat tiga sel per baris. `Type` berasal dari `item.type`; tanggal berasal dari `item.valid_to` melalui `formatValidTo`. Kolom/badge Days Left hanya dihapus dari tabel SSL; pertahankan penanda urgensi identitas dan badge kartu mobile. Tabel Domain tetap `Domain`, `Expiration Date`, `Days Left`.
- `days_left` tetap wajib di query, `SslExpiredItem`, mapper, dan guard API: masih dipakai `computeExpiryStats`, `getUrgencyInfo`, serta `useCriticalCount`. Jangan menghapus field atau memindahkan perhitungannya ke frontend hanya karena kolom tabel SSL dihapus.
- Optimasi SSL hanya diterapkan bila aman dan terbukti: bandingkan baris **serta urutan** sebelum/sesudah, `EXPLAIN`, dan waktu pada koneksi read-only jika tersedia; sertakan fixture terisolasi untuk batas 7/21 hari, expired, offset/UTC, pembulatan, JSON/tanggal invalid. Fixture tidak boleh menulis ke DB aplikasi. Subquery/CTE atau alias JSON tambahan tidak menjamin ekstraksi hanya sekali; periksa plan/eksekusinya dan jangan mengklaim lebih cepat tanpa pengukuran. Evaluasi terakhir mempertahankan query karena kandidat tidak menunjukkan manfaat; bila bukti atau akses DB tidak memadai, pertahankan query dan laporkan batas verifikasi. Perubahan penanganan data invalid memerlukan kebutuhan eksplisit tersendiri.
- Bridge wajib mengekspor `fetchSslExpired` selain `fetchDownMonitors` dan `fetchDomainExpired`; `createApp` menerima objek `AppLoaders` (`loadMonitors` + `loadSslExpired` + `loadDomainExpired`), dengan loader opsional dan guard masing-masing.
- `fetchSslExpired` mengembalikan `{ items, activeTlsMonitored }` (bukan array telanjang); tipe loader `SslExpiredLoader` mengembalikan `SslExpiredData`. `activeTlsMonitored` dihitung `ACTIVE_TLS_MONITORED_SQL` — query **portabel tunggal** (MySQL/MariaDB dan SQLite) yang memakai `COUNT(DISTINCT m.id)`, `JOIN monitor_tls_info`, dan `t.info_json LIKE '%"validTo"%'`. Jangan ganti ke `JSON_EXTRACT`/`json_extract`: keduanya spesifik dialek dan memecah sifat satu-query; `LIKE` dipilih sebagai trade-off (substring, bukan path persis). Baris count dinormalisasi `mapActiveTlsMonitored` (safe integer, fallback 0).
- Baris SSL mentah dinormalisasi di `mapSslExpiredRows`: baris dengan `valid_to`/`days_left` tak terparse dibuang (bukan di-coerce ke 0), karena tanggal rusak lebih baik hilang daripada bohong.

## Konvensi Frontend (State & Validasi)
- Trust boundary: response `fetch` divalidasi runtime (`isRecord`, `isValidStats`, `isDownMonitorsResponse`) sebelum masuk React. Jangan `as` hasil `res.json()`.
- ID monitor memakai brand `MonitorId` (`frontend/src/lib/types.ts`); konversi hanya di `toMonitorView` setelah validasi.
- State UI memakai discriminated union (`Result`, `LiveSlot`, `CountState`), bukan kombinasi boolean flag.
- Self-check tanpa framework: `node --experimental-strip-types frontend/src/lib/api.test.ts` (assert manual, tanpa `node:assert` karena tsconfig frontend tidak memuat tipe Node).
- Filter state dikelola hook `useFilters` (`frontend/src/hooks/useFilters.ts`); perubahan logika filter wajib lulus `node --experimental-strip-types frontend/src/hooks/useFilters.test.ts`.
- Input filter memakai `type="search"` dan **hanya boleh punya satu kontrol clear**: tombol `Clear` milik app (yang memanggil `clearFilters`, sama dengan `EmptyState onClear`) adalah satu-satunya affordance; tombol cancel native webkit disembunyikan lewat kelas `[&::-webkit-search-cancel-button]:appearance-none` pada input (bukan aturan warna, jadi otomatis setara di light & dark). Jangan tambah handler clear kedua. Pola yang sama berlaku untuk `MonitorSslPage.tsx` dan `MonitorDomainPage.tsx`; setiap perubahan clear-affordance wajib tetap membiarkan `filtersOn` true saat hanya chip kategori aktif.
- Ikon custom dipisah dua modul: `frontend/src/components/icons.tsx` (ikon permukaan: refresh, warn, sun/moon, Ssl, Domain, Figma, Dribbble) dan `frontend/src/components/navIcons.tsx` (set sidebar: `BrandLogoIcon`, Dashboard, Teams, Settings). Hapus ikon yang tidak terpakai bersama pemakainya (jangan sisakan ekspor mati). Aturan yang sama berlaku untuk komponen: hapus komponen mati bersama pemakainya.
- Ketiga input filter/`type="search"` diwujudkan **satu komponen** `SearchBar` (`frontend/src/components/PageChrome.tsx`), dipakai `App.tsx`, `MonitorSslPage.tsx`, dan `MonitorDomainPage.tsx`. Jangan tulis ulang `<input>` filter di halaman mana pun — itu tempat drift style/clear-affordance dimulai. Tiap input wajib punya **tepat satu** penanda fokus: border `focus:border-brand-500` (sudah punya pasangan `dark:border-slate-800`). Jangan pakai `focus:bg-*` (background default `bg-slate-50/60 dark:bg-slate-800/40` tidak boleh berubah saat fokus) dan jangan biarkan outline bawaan browser; netralkan dengan `focus:outline-none focus-visible:outline-none`. Jangan tambah `ring` kedua — itu membuat indikator fokus dobel.

## Aturan Modularitas Frontend (WAJIB)
- **Batas 200 baris**: tidak ada file sumber (`.ts`/`.tsx`) yang boleh melewati **200 baris**. Sebelum menambah kode ke file yang mendekati batas, ekstrak dulu. Skrip cek cepat:
  ```bash
  find frontend/src server/src shared -name '*.ts*' | xargs wc -l | sort -rn | awk '$1>200'
  ```
- Ekstraksi harus ke **modul bermakna**, bukan sekadar memotong file supaya angka turun: satu komponen per file, logika murni ke `lib/`, state turunan ke `hooks/`. Jangan buat `utils.ts`/`helpers.ts` serbaguna sebagai tempat buangan.
- Logika presentasi bersama (format tanggal, tier urgensi, hitung statistik, lebar bar, **persentase & rasio coverage**) **wajib** ke `frontend/src/lib/expiry.ts`; jangan duplikat ke dua halaman. Perubahan di sana wajib lulus `node --experimental-strip-types frontend/src/lib/expiry.test.ts`.
- **Jangan hitung persentase inline di komponen.** Semua pembagian yang benar-benar dipakai untuk lebar bar/badge memakai `pctOf` / `barWidth` / `fleetCoverage`; pembagian manual (`(a / b) * 100`) di JSX adalah tanda bug satuan (lihat aturan "Aturan unit" di bagian Dashboard), bukan sekadar style.
- Perpanjangan aturan lama: KPI grid, distribution bar, header, error banner, search bar, dan tabel/kartu record adalah komponen bersama — jangan salin markup-nya kembali ke halaman.

## Frontend (Layout & Data Dashboard)
- Breakpoint custom `wide` (bukan `lg`/`xl`) didefinisikan di `frontend/src/index.css`: `@custom-variant wide (@media (width >= 45rem));`. Tabel monitor tampil di `wide:block`, kartu di `wide:hidden`.
- KPI grid dashboard adalah komponen `frontend/src/components/StatsGrid.tsx`: 4 kartu (`Up`, `Down`, `Paused`, `Global Uptime`) via `grid-cols-2 lg:grid-cols-4`. `Up`/`Down`/`Paused` diambil dari `stats`; `Global Uptime` masih nilai mock, dihitung di `hooks/useDashboardState.ts` (`globalUptime`), bukan dari API. Ketika nilai ini dipindah ke backend, tambahkan field di `shared/index.ts` + guard + test sesuai aturan tiga tempat di atas.
- Tiap kartu KPI dashboard punya bar progres tipis di bawah angka. **Dua rumus berbeda, jangan disatukan**: (a) tiga kartu hitung (`Up`/`Down`/`Paused`) memakai `barWidth(count, totalMonitors, 5)` — pembilang *jumlah*, penyebut *jumlah*; (b) `Global Uptime` sudah berupa **persentase**, jadi lebarnya persentase itu sendiri (clamp `Math.min(Math.max(pct, >0 ? 5 : 0), 100)`), **bukan** dibagi `totalMonitors` lagi. Bar ini murni presentasi — jangan ubah jadi sumber data. Itu satu-satunya bar di halaman Dashboard: halaman SSL/Domain kini **tidak** lagi punya bar di kartu KPI (hanya `RiskDistribution` + `StatsGrid` yang memakai `barWidth()`/`pctOf`/`fleetCoverage`).
- KPI grid expiry (`ExpiryKpiGrid` di `ExpiryRiskPanel.tsx`, dipakai halaman SSL & Domain) = 4 kartu, masing-masing **hanya** label + angka besar + dot warna (`dotClass`). **Jangan** menambah pill badge, bar progres, atau label tier di kartu KPI: sinyal itu sudah dirender `RiskDistribution` (bar, legend, tile) di bawahnya — menambahkannya kembali berarti satu sinyal dua kali di satu layar. Props `KpiGridProps` = `{ expiredLabel, stats, fleet: { label } }`; `fleet` hanya membawa label, bukan badge/bar. Perubahan bentuk props wajib di kedua halaman sekaligus (`MonitorDomainPage.tsx` + `MonitorSslPage.tsx`) karena grid-nya shared.
- Kartu **"Active TLS Monitored"** (`MonitorSslPage.tsx`) menampilkan `activeTlsMonitored` (dari API) sebagai `totalFleet`; jangan hardcode baseline fleet (sebelumnya `Math.max(total + 100, 128)`). Mock `98.4% Up`/`88%` sudah dihapus bersama badge dan bar-nya; jangan dikembalikan.
- **Aturan unit untuk semua nilai persentase/bar**: sebelum menambah pembagian, pastikan pembilang dan penyebut sejenis. Jangan pernah membagi sebuah persentase dengan jumlah entitas (itu mencampur satuan dan hasilnya mentok di clamp `100%`). Jangan bagi sebuah nilai dengan variabel yang sama (hasilnya konstan `1`). Pembagian apa pun wajib melewati helper di `lib/expiry.ts` (`pctOf`, `barWidth`, `fleetCoverage`) yang sudah menangani denominator `0`/negatif, dan wajib punya assert di `frontend/src/lib/expiry.test.ts`.
- Judul dashboard dan teks header bersifat statis (tidak dari API), termasuk logo, nav sidebar, dan versi footer `v1.0.0` di `FilterRail.tsx`.
- **Merek (WAJIB)**: nama produk di UI selalu **Down Monitors** (dua kata, D dan M kapital) — wordmark sidebar `FilterRail.tsx` dan footer. Mark logo diekspor sebagai `BrandLogoIcon` (`components/navIcons.tsx`); **jangan** mengganti nama itu atau memakai kembali token merek lama mana pun. Geometri artwork SVG logo tidak boleh diubah saat rename; yang boleh berubah hanya nama ekspor, komentar, dan docstring. Judul dokumen `Down Monitors — Uptime Kuma Dashboard` (`frontend/index.html`) dan H1 `Header.tsx` adalah token merek **lain** (nama upstream) — jangan diganti tanpa izin eksplisit. Audit token merek harus lewat source (`grep -rin`), bukan render halaman, karena sebagian token hanya hidup sebagai identifier kode.
- Navigasi halaman memakai tab state lokal, bukan router: `NavTab = 'dashboard' | 'ssl' | 'domain'` di `FilterRail.tsx`, di-switch `useState<NavTab>` di `App.tsx`. Entri sidebar didefinisikan sebagai satu array `NAV_ITEMS` (`tab: NavTab | null`) dan dirender satu loop; badge dihitung `badgeFor(tab)` dari `count`/`sslCriticalCount`/`domainCriticalCount`. Entry "Dashboard", "Monitor SSL", dan "Monitor Domain" berfungsi; "Teams" dan "Settings" dekoratif (`tab: null`, tanpa handler `onSelectTab`) — tambah entri baru lewat `NAV_ITEMS`, dan jangan tambah rute/dependency router tanpa diminta.
- Shell dashboard bersifat edge-to-edge (`w-full min-h-screen`, tanpa frame `max-w-[1440px]`/`rounded-[36px]`/`shadow-card`); backdrop `#DDE7F6`/`#0B132B` hanya di `html` (`frontend/src/index.css`), bukan di wrapper. KPI grid dashboard (`StatsGrid.tsx`) memakai `grid-cols-2 lg:grid-cols-4` (bukan breakpoint `wide` seperti `ExpiryKpiGrid` yang dipakai halaman SSL/Domain dengan `grid-cols-1 sm:grid-cols-2 wide:grid-cols-4`), gaya `hover:border-*`. Breakpoint `wide` tetap wajib untuk pemilihan tabel-vs-kartu.
- Record monitor punya satu sumber: `DownMonitorRow.tsx` mengekspor `DownMonitorRow` (tabel) + `DownMonitorCard` (kartu) beserta skeleton-nya, dibungkus satu `MonitorRecords.tsx` (mount di `App.tsx` lewat `<MonitorRecords />`). `MonitorCards.tsx`, `DownMonitorRecord.tsx`, dan `MonitorTable.tsx` sudah tidak dipakai — hapus bersama pemakainya (butuh izin).
- Record SSL/Domain memakai pola yang sama dengan sumber tunggal `ExpiryRecords.tsx`: `ExpiryTable` (tabel) + `ExpiryCards` (kartu), keduanya dikendalikan satu array `ExpiryRecord[]` yang dibangun di halaman. `ExpiryRecordLabels.headers` wajib tetap tuple `readonly [string, string, string]`, sesuai tiga sel per baris. `ExpiryRecord.type?: string` membawa `item.type` untuk SSL: bila ada, sel kedua Type dan sel ketiga tanggal; bila `undefined` (Domain), sel kedua tanggal dan sel ketiga badge Days Left. String `type` kosong tetap sel Type kosong — gunakan pemeriksaan `undefined`/nullish seperti implementasi, bukan truthiness atau `||`. Menambah kolom/baris berarti mengubah bentuk `ExpiryRecord` + `ExpiryRecordLabels`, bukan menyalin markup ke salah satu halaman.
- Perataan di `ExpiryRecords.tsx` dan `MonitorRecords.tsx` mengikuti `text-left` tabel: jangan tambahkan `text-right` atau logika rata kanan untuk kolom terakhir. Di `ExpiryRecords.tsx`, semua header/sel tetap rata kiri, termasuk Type/Valid Until SSL dan Days Left Domain; di `MonitorRecords.tsx`, header Error pada kondisi normal maupun loading juga rata kiri. Aturan ini tidak mengubah perataan sel yang dikelola `DownMonitorRow.tsx`.
- Setelah mengubah komponen record bersama, periksa Dashboard/SSL/Domain yang terdampak, tabel desktop dan kartu mobile, light/dark; pertahankan pencarian, clear, refresh, dan empty state.

## Containerization (Docker)
### Arsitektur: Full-Stack (Frontend + Backend)
Proyek ini dipaketkan sebagai dua service dalam satu `docker-compose.yml`:

1. **frontend** — Vite + React dibangun melalui multi-stage build:
   - Stage build: `node:22-alpine` (`engines.node` frontend = `>=20.6.0`)
   - Hasil: folder `dist/` di-stage build
   - Stage runtime: `nginx:alpine` yang serve file statis dari stage build
   - `nginx.conf` mendukung client-side routing (fallback ke `index.html`)
   - `nginx` juga reverse-proxy `/api` ke service `backend` (port 4242)

2. **backend** — Express API dibangun melalui `node:22-alpine`:
   - Mengikuti `engines.node` dari `server/package.json` (`>=22.14.0`)
   - Environment variables dari `server/.env` via compose `env_file:` (bukan dihardcode)
   - Health endpoint: `GET /api/health`
   - Service mendengarkan pada port 4242

### Dockerfile Frontend (multi-stage)
- Build stage: `node:22-alpine` → `npm ci` → `npm run build` (`tsc -p tsconfig.app.json && vite build`) → hasil `dist/`
- Runtime stage: `nginx:alpine` → copy `dist/` dari build stage → konfig nginx dengan fallback routing + reverse proxy ke backend
- Container berjalan sebagai user non-root (101:101)
- Health check via `wget -qO- http://localhost:80/`
- Konfigurasi nginx.conf:
  - listen 80
  - listen [::]:80
  - root /usr/share/nginx/html
  - index index.html
  - `location /api` → reverse proxy ke `backend:4242` (resolver Docker, di-resolve saat request)
  - `location /assets/` → cache immutable untuk aset ber-hash Vite
  - `location / { try_files $uri $uri/ /index.html; }` — client-side routing fallback

### Dockerfile Backend (multi-stage)
- Build stage: `node:22-alpine` → `npm ci --include=dev` → `npm run build` (`tsc -p tsconfig.build.json`) → hasil `dist/server/src/`
- Runtime stage: `node:22-alpine` → `npm ci --omit=dev` → copy `dist/` dari build stage (source `src/` tidak ikut)
- Build context = root repo; `tsconfig.build.json` (`rootDir: "../"`) mereferensikan `../shared`
- RUN sebagai user non-root (101:101)
- Expose port 4242
- Health check via `wget -qO- "http://127.0.0.1:${PORT:-4242}/api/health"`

### docker-compose.yml
- Dua service: `frontend` (nginx:alpine, port 80) + `backend` (node:22-alpine, port 4242)
- Build context = root repo untuk kedua service
- Port mapping frontend: `${FRONTEND_PORT:-8080}:80` (host:container); port backend 4242 tidak dipublish (hanya internal; mapping `ports` dikomentari untuk debug)
- Jaringan internal Docker `monitoring-dashboard-network` untuk komunikasi antar service (frontend reverse proxy ke backend via `backend:4242`)
- Restart policy "unless-stopped" untuk keduanya; `frontend` `depends_on` `backend` (`condition: service_healthy`)
- `frontend` butuh `sysctl net.ipv4.ip_unprivileged_port_start=80` agar uid 101 bisa bind port 80
- Environment backend: DB dari `env_file: ./server/.env`; `NODE_ENV`, `PORT`, `FRONTEND_ORIGIN` dari blok `environment:`
- Jangan sertakan service database di compose ini — DB Uptime Kuma bersifat eksternal dan read-only

### .dockerignore (di root repo)
- `node_modules`
- `.git`
- `dist` (folder build hasil)
- File env lokal (`.env`, `.env.*`, tapi **jangan** exclude `.env.example` yang penting untuk referensi)
- `*.local`

## Environment Variables
- Semua environment variables mengikuti `.env.example` di masing-masing paket
- **Jangan pernah** hardcode kredensial DB (DB_TYPE, DB_HOST, DB_NAME, DB_USER, DB_PASS) ke dalam image
- Frontend `API_BASE = '/api'` adalah relatif — tidak butuh `VITE_*` env var
- Backend membaca `server/.env` via compose `env_file:`; `PORT`/`FRONTEND_ORIGIN`/`NODE_ENV` di-set di blok `environment:`

## Frontend (Dark Mode)
- Dark mode berbasis class `.dark` di `<html>`, bukan `prefers-color-scheme` murni.
- `frontend/src/index.css` wajib memuat `@custom-variant dark (&:where(.dark, .dark *));` agar varian `dark:` mengikuti class `.dark` (default Tailwind v4 mengikuti media query sistem dan mengabaikan toggle manual).
- Urutan resolusi tema saat load via inline script di `frontend/index.html` (anti-FOUC): `localStorage.theme` → `prefers-color-scheme` → light. Script inline minimal, tanpa dependency.
- Toggle di `frontend/src/hooks/useTheme.ts`; tombolnya di `PageHeader` (`components/PageChrome.tsx`): ikon moon/sun dengan `aria-label`, simpan pilihan ke `localStorage.theme`, ikuti perubahan sistem (`matchMedia` listener) hanya bila user belum memilih manual.
- Setiap class warna/background/border/placeholder WAJIB punya pasangan `dark:` — tidak ada elemen yang hanya terang.
- Badge status (`frontend/src/lib/errors.ts`): tiap `badgeClass` wajib punya pasangan gelap `bg-<warna>-900/30 text-<warna>-300 border-<warna>-500`.

## Frontend (Halaman SSL & Domain)
- Halaman SSL (`MonitorSslPage.tsx`) dan Domain (`MonitorDomainPage.tsx`) di-mount `App.tsx` hanya saat `currentTab` cocok; data dari `useSslExpired`/`useDomainExpired` (poll **5 detik**, sama seperti `useDownMonitors`).
- Keduanya **wajib** memakai komponen bersama, bukan markup sendiri: `PageHeader` + `InlineError` + `SearchBar` (`PageChrome.tsx`), `ExpiryKpiGrid` + `RiskDistribution` (`ExpiryRiskPanel.tsx`), `ExpiryTable` + `ExpiryCards` (`ExpiryRecords.tsx`). Halaman hanya boleh menyisakan: map data → `ExpiryRecord[]`, teks label, dan footer khusus halaman.
- `getUrgencyInfo` mengembalikan `tier` (`expired`/`critical`/`upcoming`) — urutan tier dipakai `RISK_TIERS` di `ExpiryRiskPanel.tsx`. Menambah tier berarti mengubah ketiganya + test.
- Ikon `SslIcon`/`DomainIcon` ada di `frontend/src/components/icons.tsx`; ikon yang tidak terpakai wajib dihapus bersama pemakainya (jangan sisakan ekspor mati).
- Sama seperti dashboard: setiap class warna/background/border wajib punya pasangan `dark:`.
- Validasi perubahan tabel/record SSL & Domain dari root: `npm --prefix frontend run build`, `npm --prefix server run typecheck`, `node --experimental-strip-types frontend/src/lib/api.test.ts`, dan `node --experimental-strip-types frontend/src/lib/expiry.test.ts` harus lolos.
- Verifikasi tabel/record SSL & Domain melalui sidebar memakai Playwright CLI pada viewport **1440px dan 375px**, masing-masing **light/dark**. Cocokkan jumlah header/sel dan isi kolom (termasuk Type kosong), format tanggal UTC, urgensi/statistik/badge navigasi, breakpoint `wide`, perataan kiri, pencarian/clear/refresh, serta loading/error/empty state. Bila API kosong, gunakan mock **hanya dalam sesi browser**, tandai screenshot sebagai data simulasi, dan jangan isi DB aplikasi. Laporkan pemeriksaan yang benar-benar dijalankan beserta lokasi screenshot dan keterbatasannya.

## Peta Modul Frontend (letak wajib)
Sebelum menambah kode, cek apakah modul berikut sudah punya tempatnya — jangan bikin file baru untuk hal yang sudah punya rumah:

| Tanggung jawab | Modul |
|---|---|
| Format tanggal, tier urgensi, statistik expiry, lebar bar, persentase/coverage | `lib/expiry.ts` (+`.test.ts`) |
| Guard runtime response & `fetch*` | `lib/api.ts` (+`.test.ts`) |
| Badge kategori error | `lib/errors.ts` |
| Tipe domain bersama | `shared/index.ts` |
| Derived state dashboard (filter, slot, count, denominator KPI) | `hooks/useDashboardState.ts` |
| Filter logika + chip kategori | `hooks/useFilters.ts` (+`.test.ts`) |
| Header, error inline, search bar | `components/PageChrome.tsx` |
| KPI grid + distribution bar expiry | `components/ExpiryRiskPanel.tsx` |
| Tabel/kartu record expiry | `components/ExpiryRecords.tsx` |
| KPI grid dashboard | `components/StatsGrid.tsx` |
| Tabel/kartu record monitor | `components/MonitorRecords.tsx` + `DownMonitorRow.tsx` |
| Sidebar, `NAV_ITEMS`, `NavTab`, footer versi | `components/FilterRail.tsx` |
| Ikon permukaan / ikon sidebar | `components/icons.tsx` / `components/navIcons.tsx` |

## Aturan (ditingkatkan)
- Jangan tambah dependency tanpa izin
- Jangan service di luar yang diminta (termasuk database)
- Jangan tambah fitur di luar yang diminta
- Stop & tanya sebelum: hapus file, ubah schema DB, install dependency baru, docker push ke registry mana pun, atau commit/push ke git
- Image harus dibangun dengan `docker compose build` atau `docker compose up --build`
- Jalankan `docker compose up` untuk menjalankan keduanya sekaligus
- Firewall / isolation: jalankan container sebagai user non-root
- Scan vulnerability teratur dengan `docker scout` atau `docker buildx imagetools inspect`
- Base image selalu diupdate untuk memperbaiki CVE

## Menjalankan Proyek
Dari root repo:
```bash
# 1. Build & jalankan keduanya (frontend + backend)
docker compose up --build
```
Setelah pertama kali berjalan, akses di: `http://localhost:8080`

```bash
# 2. Hentikan keduanya
docker compose down
```

```bash
Dalam mode development, jalankan (dua terminal):
npm run dev:server      # starts Express on http://localhost:4242
npm run dev:frontend    # starts Vite on http://   localhost:5173
# (Opsional) npm run dev:frontend untuk menyediakan proxy /api → localhost:4242
```

## Struktur File Container
Setiap paket harus memiliki file berikut:
- `Dockerfile` — definisi build dan runtime (frontend dan backend masing-masing punya)
- `docker-compose.yml` — orkestrasi keduanya (di root)
- `.dockerignore` — mengurangi layer image (di root)
- `nginx.conf` — hanya di `frontend/` untuk runtime nginx
- `server/.env.example` — variabel environment untuk backend (sudah ada)
- `frontend/.env.example` — dibuat kosong atau disalin dari root karena `API_BASE` relatif

## Image Size Target
- Frontend ≤ 50MB (nginx:alpine + dist)
- Backend ≤ 150MB (node:alpine + production deps)