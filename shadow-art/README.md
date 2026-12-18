# Shadow Art — persegi & silinder

Situs statis, tanpa build step. Deploy ke Vercel apa adanya (root proyek = folder ini).

## Halaman
`index.html` (beranda), `persegi.html`, `silinder.html`, `lihat-stl.html` — navbar seragam dari `css/nav.css`.

## Struktur
- `persegi.html`, `silinder.html` — halaman + UI (hanya markup & gaya); `css/nav.css` — navbar bersama
- `js/persegi.js`, `js/silinder.js` — logika UI & geometri tiap bentuk
- `js/compute/` — komputasi murni (medan proyeksi → kontur), dipakai worker dan tes
- `js/workers/` — pembungkus tipis module worker
- `js/core/` — kode bersama: `tracer` (marching squares subpiksel), `sampler`, `pdf` (PDF vektor),
  `zip`, `png`, `pool` (worker paralel), `trim` (pangkas tinggi), `draw`, `image`, `util`
- `js/persegi-stl.js`, `js/silinder-stl.js` — UI ekspor STL (badan + tutup + laporan) untuk persegi dan silinder
- `js/core/stl-tabung.js` — STL silinder: poligon-N, ruang rangkaian dalam cakram, dinding sisi-datar berlapis; `stl-ui.js` — nilai bawaan & pembacaan parameter bersama
- `js/core/` juga memuat: `triangulate` (poligon berlubang), `mesh` (ekstrusi, STL biner, uji watertight),
  `islands` (pulau pejal + jembatan, bentang atap), `stl-box` (parameter, ruang rangkaian, badan, tutup)
- `tests/` — tes golden, mesh, dan STL (Node) + fixture sintetis

## Penampil STL mandiri
`lihat-stl.html` — satu file tanpa dependensi (juga jalan lewat `file://`): render 3D WebGL dan proyeksi bayangan dengan melacak sinar dari titik lampu menembus STL yang sebenarnya (BVH), lengkap dengan perbandingan terhadap gambar sumber (angka kecocokan dan peta selisih). Uji ujung-ke-ujung: bayangan STL persegi dan silinder cocok ± 99,6% dengan gambar sumber.

## Jalankan lokal
Module & worker tidak jalan lewat `file://`. Pakai server statis:

    python3 -m http.server 8123

lalu buka http://localhost:8123/persegi.html

## Tes

    npm test                      # atau: node --test tests/*.test.mjs
    UPDATE_GOLDEN=1 npm test      # hanya bila perubahan hasil memang disengaja

## Ekspor STL (persegi & silinder)
Badan terpadu: alas, rim bersekat (18650, TP4056 Type-C, saklar 13×8), boss sekrup, tiang berlubang kabel,
dan 4 dinding pola dibuat berlapis (lubang searah sinar). Tutup terpisah. Satuan mm, STL biner.
Termasuk: bay baterai longgar, rel penopang PCB modul, lubang USB-C bertingkat (kantong colokan), takik jalur kabel di dasar rusuk, counterbore sekrup di tutup, dan laporan teks (.txt).
Setiap benda adalah cangkang tertutup yang bersentuhan/bertumpuk; slicer menggabungkannya.
Uji watertight dijalankan per cangkang di UI dan di `npm test`. Periksa dulu di slicer sebelum mencetak.

Silinder: dinding dibuat poligon-N (N otomatis, sagitta ≤ 0,08 mm); tiap sisi datar memakai optik dinding yang sama dengan persegi.
Analisis keliling penuh (resolusi kasar) menemukan komponen pejal yang tidak tersambung ke dasar (mis. pita melingkar) dan menambahkan satu penopang 1,2 mm ke dasar. Penopang tunggal membuat bagiannya tersambung, tetapi bagian yang menggantung tetap butuh support/bridging saat dicetak — laporan memberi peringatan bentang atap.

## Penopang atap
Atap lubang datar yang lebih panjang dari ambang (bawaan 30 mm, 0 = mati) diberi penopang vertikal 1,2 mm tiap ≤ ambang, turun ke pejal/dasar. Silinder memakai peta terbuka keliling penuh sehingga pita melingkar juga terpenuhi.
