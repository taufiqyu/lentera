# 🌗 Shadow Art Pro: Dokumentasi Teknis

Dokumentasi ini menjelaskan secara mendalam mengenai arsitektur, metode, dan perhitungan matematis yang digunakan dalam mesin *Inverse Shadow Projection* ini.

---

## 🛠️ Stack Teknologi (Pustaka)

Skrip ini dibangun menggunakan pustaka Python standar industri untuk pemrosesan citra dan komputasi ilmiah:

* **`numpy`**: Digunakan untuk operasi matriks *vectorized*. Memungkinkan kalkulasi koordinat ribuan piksel secara simultan untuk performa tinggi.
* **`cv2` (OpenCV)**: Pustaka utama untuk manipulasi gambar, terutama fungsi `cv2.remap` untuk melakukan transformasi proyeksi dan `cv2.THRESH_OTSU` untuk segmentasi bayangan.
* **`fpdf2`**: Generator PDF yang memungkinkan penempatan elemen dengan presisi milimeter, memastikan hasil cetak memiliki skala 1:1.
* **`concurrent.futures`**: Digunakan untuk *multi-threading*, memungkinkan rendering berbagai sisi panel dilakukan secara paralel pada CPU.

---

## 📐 Metode Pemrosesan Citra

Proses pembuatan pola dilakukan dengan metode **Inverse Mapping** (Pemetaan Balik):

1. **Inisialisasi**: Skrip mendefinisikan kanvas fisik berdasarkan dimensi yang diinput pengguna.
2. **Transformasi Koordinat**: Alih-alih memproses gambar asli, skrip menghitung "asal muasal" setiap titik di kertas fisik terhadap gambar sumber di lantai.
3. **Interpolasi**: Menggunakan `cv2.remap` dengan *Cubic Interpolation* untuk memastikan transisi bayangan tetap halus dan tidak pecah.
4. **Binarisasi**: Menerapkan *Otsu Thresholding* untuk memastikan area yang harus dibuang (terang) dan yang dipertahankan (bayangan) memiliki kontras yang tajam.

---

## 🧮 Dasar Matematis: Inverse Shadow Projection

Mesin ini menggunakan prinsip **Teorema Thales** dan geometri proyektif. Asumsi dasarnya adalah sumber cahaya titik berada di $(0, 0, Z)$ dan gambar bayangan berada di bidang lantai $(z = 0)$.

Faktor skala proyeksi ($k$) didefinisikan sebagai:
$$k = 1 - \frac{z_{fisik}}{Z}$$

### 1. Geometri Kotak (Box)
Untuk setiap koordinat fisik $(x_{fisik}, y_{fisik}, z_{fisik})$ pada dinding, posisi piksel terkait pada gambar sumber $(X_{img}, Y_{img})$ adalah:

* **Sumbu X (Panel Samping)**: $X_{img} = \frac{x_{fisik}}{k}$
* **Sumbu Y (Panel Depan/Belakang)**: $Y_{img} = \frac{y_{fisik}}{k}$

### 2. Geometri Silinder
Menggunakan pendekatan koordinat polar dengan radius $R$ dan sudut $\theta$:

* $X_{img} = \frac{R \cdot \cos(\theta)}{k}$
* $Y_{img} = \frac{R \cdot \sin(\theta)}{k}$

### 3. Validasi Keamanan
Untuk mencegah *division by zero* atau distorsi yang tidak mungkin secara fisik, skrip menerapkan *hard-stop* validasi. Jika kerucut cahaya (berdasarkan `rasio_radius`) lebih kecil dari radius silinder, sistem akan menghentikan proses untuk menghindari kalkulasi nilai negatif yang tidak valid.

---

## 📁 Struktur Dokumen
* **`main.py`**: Entry point dan menu CLI.
* **`engine.py`**: Logika utama `numpy` dan `opencv`.
* **`exporter.py`**: Modul pembentukan PDF dan SVG.
* **`utils.py`**: Fungsi pembantu (kalkulasi ketebalan material dan validasi).
