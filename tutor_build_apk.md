# Tutorial Lengkap: Build File `.apk` dari HTML/CSS/JS Vanilla Menggunakan GitHub Actions & Capacitor (Langsung dari HP)

Panduan ini membahas cara mengubah proyek web sederhana (**HTML, CSS, dan JavaScript vanilla**) menjadi file **`.apk` Android** tanpa memerlukan laptop atau PC. Semua proses kompilasi dilakukan oleh server **GitHub Actions** secara otomatis, sehingga RAM dan baterai HP tetap aman.

---

## 1. Persiapan & Syarat

Sebelum mulai, pastikan kamu sudah menyiapkan:
1. **Akun GitHub** (gratis).
2. **Aplikasi GitHub di HP** atau browser (Chrome/Firefox).
3. **File proyek web vanilla** minimal berisi `index.html`.
   * Pastikan semua *path* aset (CSS, JS, gambar) menggunakan **path relatif** (contoh: `./style.css` dan `./app.js`, bukan `C:/...` atau `/root/...`).

---

## 2. Struktur Folder Repositori

Buat repositori baru di GitHub (misalnya `aplikasi-web-pertama`), lalu susun folder proyekmu seperti ini:

```text
aplikasi-web-pertama/
├── www/
│   ├── index.html       <-- Halaman utama (wajib)
│   ├── style.css        <-- Opsional
│   └── app.js           <-- Opsional
└── .github/
    └── workflows/
        └── build-apk.yml
```

> **Catatan:** Kamu **tidak perlu** mengunggah folder `android/` atau `node_modules/` dari HP. Server GitHub akan membuat dan menyinkronkannya secara otomatis saat proses *build*.

---

## 3. Membuat File `build-apk.yml`

Di repositori GitHub kamu:
1. Pilih **Add file** → **Create new file**.
2. Pada kolom nama file, ketik tepat seperti ini:
   `.github/workflows/build-apk.yml`
3. Salin dan tempel seluruh kode berikut:

```yaml
name: Build Android APK

on:
  push:
    branches: [ "main" ]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    # Hanya jalan jika pesan commit mengandung "[build]" ATAU ditekan manual
    if: contains(github.event.head_commit.message, '[build]') || github.event_name == 'workflow_dispatch'

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Setup Java JDK 21
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '21'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Install & Inisialisasi Capacitor
        run: |
          if [ ! -f package.json ]; then
            npm init -y
          fi

          npm install @capacitor/core @capacitor/cli @capacitor/android

          # Ubah nama aplikasi & ID sesuai proyekmu
          if [ ! -f capacitor.config.json ]; then
            npx cap init "AplikasiSaya" "com.belajar.aplikasisaya" --web-dir www
          fi

          if [ ! -d android ]; then
            npx cap add android
          fi
          npx cap sync android

      - name: Build Debug APK
        run: |
          cd android
          chmod +x gradlew
          ./gradlew assembleDebug

      - name: Upload APK ke Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: app-debug
          path: android/app/build/outputs/apk/debug/app-debug.apk
```

### Kustomisasi Nama & ID Aplikasi
Pada bagian `npx cap init`, ubah sesuai proyekmu:
* `"AplikasiSaya"`: Nama aplikasi yang muncul di layar utama HP.
* `"com.belajar.aplikasisaya"`: *Package Name* / ID unik aplikasi (huruf kecil semua, tanpa spasi, dipisahkan titik).
* `www`: Nama folder tempat file `index.html` disimpan.

---

## 4. Cara Menghemat Kuota Build (Pemicu `[build]`)

Workflow di atas sudah dilengkapi filter agar **tidak setiap *commit* memicu proses *build***:

* **Commit biasa (tidak build APK):**
  * Contoh pesan commit: `rapikan warna tombol css`
  * Hasil: Workflow langsung di-*skip* (hemat kuota menit GitHub).
* **Commit dengan kata kunci `[build]` (otomatis build APK):**
  * Contoh pesan commit: `tambah fitur simpan data [build]`
  * Hasil: GitHub Actions langsung memproses *build* file `.apk`.
* **Build manual lewat tombol:**
  * Buka tab **Actions** → pilih **Build Android APK** → tekan **Run workflow**.

---

## 5. Cara Mengunduh dan Install `.apk` di HP

1. Setelah melakukan *commit* dengan `[build]` (atau menekan **Run workflow**), buka tab **Actions** di repositori GitHub.
2. Tunggu proses **Build Android APK** hingga selesai (sekitar **2–4 menit**) dan ikon berubah menjadi **centang hijau**.
3. Klik nama *workflow run* tersebut.
4. Gulir ke bawah ke bagian **Artifacts**, lalu ketuk **`app-debug`** untuk mengunduh file `.zip`.
5. Ekstrak file `.zip` tersebut menggunakan aplikasi *File Manager* di HP.
6. Ketuk file **`app-debug.apk`** untuk memasangnya. *(Jika muncul peringatan sumber tidak dikenal, izinkan sementara pemasangan dari File Manager).*

---

## 6. Pemecahan Masalah (Troubleshooting)

* **Layar putih saat aplikasi dibuka:**
  * Periksa kembali apakah `index.html` benar-benar berada di dalam folder `www/`.
  * Pastikan pemanggilan CSS/JS menggunakan path relatif (`./style.css`, bukan `/style.css`).
* **Workflow tidak jalan saat commit:**
  * Pastikan pesan commit menggunakan huruf kecil persis: `[build]`.
  * Pastikan kamu melakukan commit ke branch `main`.
* **Build gagal (*cross* merah):**
  * Klik langkah yang berwarna merah di tab **Actions** untuk membaca log *error*-nya. Biasanya terjadi jika ada salah ketik pada nama folder atau format *Package ID*.