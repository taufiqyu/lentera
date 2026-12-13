# Shadow Art — persegi & silinder

Situs statis, tanpa build step. Deploy ke Vercel apa adanya (root proyek = folder ini).

## Struktur
- `persegi.html`, `silinder.html` — halaman + UI (hanya markup & gaya)
- `js/persegi.js`, `js/silinder.js` — logika UI & geometri tiap bentuk
- `js/compute/` — komputasi murni (medan proyeksi → kontur), dipakai worker dan tes
- `js/workers/` — pembungkus tipis module worker
- `js/core/` — kode bersama: `tracer` (marching squares subpiksel), `sampler`, `pdf` (PDF vektor),
  `zip`, `png`, `pool` (worker paralel), `trim` (pangkas tinggi), `draw`, `image`, `util`
- `tests/` — tes golden (Node) + fixture sintetis

## Jalankan lokal
Module & worker tidak jalan lewat `file://`. Pakai server statis:

    python3 -m http.server 8123

lalu buka http://localhost:8123/persegi.html

## Tes

    npm test                      # atau: node --test tests/*.test.mjs
    UPDATE_GOLDEN=1 npm test      # hanya bila perubahan hasil memang disengaja
