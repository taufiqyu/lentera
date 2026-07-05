# -*- coding: utf-8 -*-
"""
Shadow Art Pro v4.2 — High-Precision Inverse Shadow Projection Engine
Pembaruan v4.2:
  - Fix: Halaman 1 PDF dikhususkan murni untuk panduan & kalibrasi.
  - Fix: Margin halaman panel PDF direduksi (5mm) untuk ruang potong maksimal.
  - Fix: Labeling pada panel cetak dibuat minimalis dan rapi.
  - Fix: Deteksi kontras otomatis dengan metode Otsu Thresholding.
  - Fix: Validasi radius/zero-division menjadi hard-stop di awal.
"""

import os
import sys
import glob
import math
import argparse
import subprocess
import importlib
from dataclasses import dataclass
from typing import List, Dict, Tuple, Optional

# ============================================================================
# 0. DEPENDENCY CHECKER
# ============================================================================

DEPENDENCIES = [
    ("numpy",       "numpy",           True,  "Operasi array & vektor"),
    ("cv2",         "opencv-python",   True,  "Image processing & remap"),
    ("fpdf",        "fpdf2",           True,  "Generate PDF A4 skala 1:1"),
    ("questionary", "questionary",     False, "Menu interaktif (arrow-based)"),
    ("rich",        "rich",            False, "Tabel, panel, progress bar"),
]

def _check_module(import_name: str) -> bool:
    try:
        importlib.import_module(import_name)
        return True
    except ImportError:
        return False

def _pip_install(pip_name: str) -> bool:
    try:
        subprocess.check_call(
            [sys.executable, "-m", "pip", "install", pip_name],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        return True
    except subprocess.CalledProcessError:
        return False

def check_and_install_dependencies() -> bool:
    missing = [(imp, pip, wajib, desc)
               for imp, pip, wajib, desc in DEPENDENCIES
               if not _check_module(imp)]
    if not missing:
        return True

    print("=" * 65)
    print("  Dependency Checker - Shadow Art Pro v4.2")
    print("=" * 65)

    missing_wajib = [m for m in missing if m[2]]
    missing_ops   = [m for m in missing if not m[2]]

    if missing_wajib:
        print("\n  Library WAJIB yang belum terinstall:")
        for imp, pip, _, desc in missing_wajib:
            print(f"   - {pip:20s} -- {desc}")
    if missing_ops:
        print("\n  Library OPSIONAL yang belum terinstall:")
        for imp, pip, _, desc in missing_ops:
            print(f"   - {pip:20s} -- {desc}")

    all_missing = missing_wajib + missing_ops
    print(f"\nAkan menginstall {len(all_missing)} package via pip.")

    installed_ok = True
    for imp, pip_name, wajib, desc in all_missing:
        tag = "WAJIB" if wajib else "OPSIONAL"
        while True:
            answer = input(f"  Install '{pip_name}' [{tag}]? (Y/n): ").strip().lower()
            if answer in ("", "y", "yes"):
                print(f"    Installing {pip_name}...", end=" ", flush=True)
                if _pip_install(pip_name):
                    print("OK!")
                else:
                    print("\n    GAGAL! Sistem mungkin mengunci instalasi (PEP 668).")
                    print("    Saran: Jika di HP (Pydroid 3), install via menu 'Pip' di aplikasi.")
                    print("    Saran: Jika di PC Linux, gunakan Virtual Environment (venv).")
                    if wajib: installed_ok = False
                break
            elif answer in ("n", "no"):
                if wajib:
                    print(f"    '{pip_name}' WAJIB diperlukan.")
                    installed_ok = False
                else:
                    print("    Dilewati.")
                break
            else:
                print("    Ketik Y atau n.")

    print("=" * 65)
    return installed_ok


if not check_and_install_dependencies():
    print("\n[ERROR] Dependency wajib tidak terpenuhi.")
    sys.exit(1)


# ============================================================================
# 1. IMPORTS
# ============================================================================

import numpy as np
import cv2
import concurrent.futures
from fpdf import FPDF

try:
    from fpdf.enums import XPos, YPos
    _FPDF_HAS_XPOS = True
except ImportError:
    _FPDF_HAS_XPOS = False

try:
    import questionary
    from questionary import Validator, ValidationError
    HAS_QUESTIONARY = True
except ImportError:
    HAS_QUESTIONARY = False

try:
    from rich.console import Console
    from rich.panel import Panel
    from rich.table import Table
    HAS_RICH = True
    console = Console()
except ImportError:
    HAS_RICH = False
    class _DummyConsole:
        def print(self, *a, **k): print(*a)
    console = _DummyConsole()


# ============================================================================
# 2. KONSTANTA & KONFIGURASI
# ============================================================================

SHAPE_BOX = "box"
SHAPE_SILINDER = "silinder"

@dataclass
class BoxConfig:
    image_path: str
    Z: float
    X: float
    Y: float
    rasio_radius: float
    res_px_per_cm: int
    thickness_mm: float
    include_alas: bool
    source_size_cm: float
    out_dir: str
    shape: str = SHAPE_BOX
    diameter: float = 0.0
    num_segments: int = 4
    overlap_mm: float = 10.0

    def validate(self) -> List[str]:
        errors = []
        if not os.path.isfile(self.image_path):
            errors.append(f"File tidak ditemukan: {self.image_path}")
        if self.Z <= 0: errors.append("Z (tinggi) harus > 0")
        if self.rasio_radius <= 0: errors.append("rasio-radius harus > 0")
        if self.res_px_per_cm < 10: errors.append("Resolusi minimal 10 px/cm")
        if self.res_px_per_cm > 500: errors.append("Resolusi terlalu tinggi (>500)")
        if self.source_size_cm <= 0: errors.append("source-size harus > 0")
        if self.thickness_mm < 0: errors.append("thickness tidak boleh negatif")

        if self.shape == SHAPE_BOX:
            if self.X <= 0: errors.append("X harus > 0")
            if self.Y <= 0: errors.append("Y harus > 0")

        elif self.shape == SHAPE_SILINDER:
            if self.diameter <= 0: errors.append("Diameter harus > 0")
            if self.num_segments < 2: errors.append("Jumlah segmen minimal 2")
            if self.num_segments > 24: errors.append("Jumlah segmen maksimal 24")
            if self.overlap_mm < 0: errors.append("Overlap tidak boleh negatif")

            R_cyl = self.diameter / 2.0
            R_light = self.rasio_radius * self.Z
            
            if R_light <= R_cyl:
                errors.append(
                    f"Radius silinder ({R_cyl:.1f} cm) terlalu besar untuk radius cahaya ({R_light:.1f} cm). "
                    f"Tinggi panel akan menjadi 0. Perbesar rasio-radius atau perkecil diameter."
                )

            seg_w = (math.pi * self.diameter) / self.num_segments + self.overlap_mm / 10.0
            if seg_w > 27.0:
                errors.append(
                    f"Lebar segmen ({seg_w:.1f} cm) melebihi kertas A4 (27 cm). "
                    f"Tambah jumlah segmen atau kurangi diameter."
                )
        else:
            errors.append(f"Shape tidak dikenal: {self.shape}")

        return errors


# ============================================================================
# 3. UTILITY FUNCTIONS
# ============================================================================

def hitung_tinggi_panel_box(Z: float, X: float, Y: float, rasio_radius: float) -> float:
    R = rasio_radius * Z
    dX, dY = X / 2.0, Y / 2.0
    h_ab = Z * (1.0 - dY / R) if R > dY else 0.0
    h_kk = Z * (1.0 - dX / R) if R > dX else 0.0
    return max(h_ab, h_kk)


def hitung_tinggi_panel_silinder(Z: float, diameter: float, rasio_radius: float) -> float:
    R_cyl = diameter / 2.0
    R_light = rasio_radius * Z
    if R_light <= R_cyl:
        return 0.0
    return Z * (1.0 - R_cyl / R_light)


def contours_to_svg_path(contours, approx_epsilon_ratio=0.001) -> str:
    if not contours:
        return ""
    segments = []
    for c in contours:
        if len(c) < 3:
            continue
        epsilon = approx_epsilon_ratio * cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, epsilon, True)
        pts = approx.reshape(-1, 2)
        if len(pts) < 3:
            continue
        seg = f"M {pts[0][0]},{pts[0][1]} " + \
              " ".join(f"L {p[0]},{p[1]}" for p in pts[1:]) + " Z"
        segments.append(seg)
    return " ".join(segments)


def format_num(num: float) -> str:
    return f"{num:g}"


# ============================================================================
# 4. GEOMETRI — BOX
# ============================================================================

def compute_mapping_box(side: str, config: BoxConfig,
                        px_w: int, px_h: int, px_per_cm: float,
                        w_cm_nominal: float, panel_height_cm: float,
                        cx0: float, cy0: float, scale_cm_per_px: float
                        ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    PX, PY = np.meshgrid(np.arange(px_w), np.arange(px_h))

    if side == 'Alas':
        x_cm = (PX / px_per_cm) - (config.X / 2.0)
        y_cm = (config.Y / 2.0) - (PY / px_per_cm)
        sx = (x_cm / scale_cm_per_px) + cx0
        sy = cy0 - (y_cm / scale_cm_per_px)
        valid_mask = np.ones_like(sx, dtype=bool)
    else:
        g = (PX / px_per_cm) - (w_cm_nominal / 2.0)
        z_fisik = panel_height_cm - (PY / px_per_cm)
        k = 1.0 - (z_fisik / config.Z)
        valid_mask = k > 0

        tX = np.zeros_like(g)
        tY = np.zeros_like(g)

        if side == 'Atas':
            tX = np.where(valid_mask, g / k, 0)
            tY = np.where(valid_mask, (config.Y / 2.0) / k, 0)
        elif side == 'Bawah':
            tX = np.where(valid_mask, -g / k, 0)
            tY = np.where(valid_mask, (-config.Y / 2.0) / k, 0)
        elif side == 'Kanan':
            tX = np.where(valid_mask, (config.X / 2.0) / k, 0)
            tY = np.where(valid_mask, -g / k, 0)
        elif side == 'Kiri':
            tX = np.where(valid_mask, (-config.X / 2.0) / k, 0)
            tY = np.where(valid_mask, g / k, 0)

        sx = (tX / scale_cm_per_px) + cx0
        sy = cy0 - (tY / scale_cm_per_px)
        sx[~valid_mask] = -1
        sy[~valid_mask] = -1

    return sx, sy, valid_mask


# ============================================================================
# 5. GEOMETRI — SILINDER
# ============================================================================

def compute_mapping_silinder(seg_idx: int, config: BoxConfig,
                             px_w: int, px_h: int, px_per_cm: float,
                             panel_height_cm: float,
                             cx0: float, cy0: float, scale_cm_per_px: float
                             ) -> Tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    N = config.num_segments
    R = config.diameter / 2.0
    overlap_cm = config.overlap_mm / 10.0

    seg_angle = 2.0 * math.pi / N
    theta_start = seg_idx * seg_angle
    theta_end = (seg_idx + 1) * seg_angle

    overlap_angle = overlap_cm / R if R > 0 else 0
    theta_end_with_overlap = theta_end + overlap_angle

    PX, PY = np.meshgrid(np.arange(px_w), np.arange(px_h))
    theta_range = theta_end_with_overlap - theta_start
    theta = theta_start + (PX.astype(np.float64) / max(px_w - 1, 1)) * theta_range
    z_fisik = panel_height_cm - (PY.astype(np.float64) / px_per_cm)

    k = 1.0 - (z_fisik / config.Z)
    valid_mask = k > 0.001

    tX = np.where(valid_mask, R * np.cos(theta) / k, 0)
    tY = np.where(valid_mask, R * np.sin(theta) / k, 0)

    sx = (tX / scale_cm_per_px) + cx0
    sy = cy0 - (tY / scale_cm_per_px)
    sx[~valid_mask] = -1
    sy[~valid_mask] = -1

    main_arc_cm = R * seg_angle
    overlap_px_start = int(round(main_arc_cm * px_per_cm))

    return sx, sy, valid_mask, overlap_px_start


# ============================================================================
# 6. RENDERING
# ============================================================================

def render_panel(src_img: np.ndarray, sx: np.ndarray, sy: np.ndarray) -> np.ndarray:
    return cv2.remap(
        src_img, sx.astype(np.float32), sy.astype(np.float32),
        interpolation=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT, borderValue=255,
    )

def apply_thickness_inset(panel_img: np.ndarray, thickness_mm: float,
                          px_per_cm: float) -> Tuple[np.ndarray, float]:
    if thickness_mm <= 0:
        return panel_img, 0.0
    inset_px = int(round((thickness_mm / 10.0) * px_per_cm))
    if inset_px > 0 and inset_px * 2 < panel_img.shape[1]:
        panel_img = panel_img[:, inset_px:-inset_px]
        return panel_img, thickness_mm * 2.0 / 10.0
    return panel_img, 0.0

def draw_dashed_line_vertical(img: np.ndarray, x: int, h: int,
                              px_per_cm: float, color: int = 160):
    dash_px = max(4, int(round(0.3 * px_per_cm)))
    gap_px = max(3, int(round(0.2 * px_per_cm)))
    y = 0
    while y < h:
        y_end = min(y + dash_px, h)
        cv2.line(img, (x, y), (x, y_end), color, 1)
        y = y_end + gap_px


# ============================================================================
# 7. ORCHESTRATOR — BOX
# ============================================================================

def proses_sisi_box(side: str, config: BoxConfig,
                    w_src: int, h_src: int, cx0: float, cy0: float,
                    scale_cm_per_px: float, panel_height_cm: float,
                    src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    w_cm_nominal = config.X if side in ('Atas', 'Bawah', 'Alas') else config.Y
    h_cm_nominal = config.Y if side == 'Alas' else panel_height_cm

    px_w = int(round(w_cm_nominal * px_per_cm))
    px_h = int(round(h_cm_nominal * px_per_cm))

    sx, sy, valid_mask = compute_mapping_box(
        side, config, px_w, px_h, px_per_cm,
        w_cm_nominal, panel_height_cm, cx0, cy0, scale_cm_per_px
    )
    panel_img = render_panel(src_img.copy(), sx, sy)

    w_cm_final = w_cm_nominal
    if side not in ('Alas', 'Atas', 'Bawah'):
        panel_img, reduction = apply_thickness_inset(panel_img, config.thickness_mm, px_per_cm)
        w_cm_final -= reduction
        px_w = panel_img.shape[1]

    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    dim_str = f"{format_num(w_cm_final)}x{format_num(h_cm_nominal)}"
    base_name = f"panel_{side.lower()}_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    svg_path = os.path.join(config.out_dir, f"{base_name}.svg")

    cv2.imwrite(png_path, panel_bin)

    contours, _ = cv2.findContours(
        cv2.bitwise_not(panel_bin), cv2.RETR_TREE, cv2.CHAIN_APPROX_TC89_L1
    )
    svg_path_d = contours_to_svg_path(contours)

    svg_string = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" '
        f'viewBox="0 0 {px_w} {px_h}" '
        f'width="{w_cm_final}cm" height="{h_cm_nominal}cm">\n'
        '  <rect width="100%" height="100%" fill="#ffffff"/>\n'
        f'  <path d="{svg_path_d}" fill="#14171c" stroke="none" fill-rule="evenodd"/>\n'
        '</svg>'
    )
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(svg_string)

    return {"side": side, "label": side.upper(), "png_path": png_path,
            "w_cm": w_cm_final, "h_cm": h_cm_nominal, "overlap_px": -1}


# ============================================================================
# 8. ORCHESTRATOR — SILINDER
# ============================================================================

def proses_segmen_silinder(seg_idx: int, config: BoxConfig,
                           w_src: int, h_src: int, cx0: float, cy0: float,
                           scale_cm_per_px: float, panel_height_cm: float,
                           src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    R = config.diameter / 2.0
    overlap_cm = config.overlap_mm / 10.0

    seg_angle = 2.0 * math.pi / config.num_segments
    main_arc_cm = R * seg_angle
    total_w_cm = main_arc_cm + overlap_cm
    h_cm_nominal = panel_height_cm

    px_w = int(round(total_w_cm * px_per_cm))
    px_h = int(round(h_cm_nominal * px_per_cm))

    sx, sy, valid_mask, overlap_px_start = compute_mapping_silinder(
        seg_idx, config, px_w, px_h, px_per_cm,
        panel_height_cm, cx0, cy0, scale_cm_per_px
    )

    panel_img = render_panel(src_img.copy(), sx, sy)
    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    has_overlap = config.overlap_mm > 0 and overlap_px_start < px_w
    if has_overlap:
        panel_bin[:, overlap_px_start:] = 255
        draw_dashed_line_vertical(panel_bin, overlap_px_start, px_h, px_per_cm, color=140)

    seg_label = f"seg{seg_idx + 1:02d}"
    dim_str = f"{format_num(main_arc_cm)}x{format_num(h_cm_nominal)}"
    base_name = f"silinder_{seg_label}_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    svg_path = os.path.join(config.out_dir, f"{base_name}.svg")

    cv2.imwrite(png_path, panel_bin)

    panel_main_only = panel_bin.copy()
    if has_overlap:
        panel_main_only[:, overlap_px_start:] = 255

    contours, _ = cv2.findContours(
        cv2.bitwise_not(panel_main_only), cv2.RETR_TREE, cv2.CHAIN_APPROX_TC89_L1
    )
    svg_path_d = contours_to_svg_path(contours)

    overlap_svg = ""
    if has_overlap:
        overlap_svg = (
            f'  <line x1="{overlap_px_start}" y1="0" x2="{overlap_px_start}" y2="{px_h}" '
            f'stroke="#cc0000" stroke-width="1.5" stroke-dasharray="6,3"/>\n'
        )

    svg_string = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" '
        f'viewBox="0 0 {px_w} {px_h}" width="{total_w_cm}cm" height="{h_cm_nominal}cm">\n'
        '  <rect width="100%" height="100%" fill="#ffffff"/>\n'
        f'  <path d="{svg_path_d}" fill="#14171c" stroke="none" fill-rule="evenodd"/>\n'
        f'{overlap_svg}'
        '</svg>'
    )
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(svg_string)

    return {
        "side": f"Seg {seg_idx + 1}",
        "label": f"SEG {seg_idx + 1}",
        "png_path": png_path,
        "w_cm": total_w_cm,
        "h_cm": h_cm_nominal,
        "overlap_px": overlap_px_start if has_overlap else -1,
    }


def proses_alas_silinder(config: BoxConfig,
                         w_src: int, h_src: int, cx0: float, cy0: float,
                         scale_cm_per_px: float, src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    D = config.diameter

    px_w = int(round(D * px_per_cm))
    px_h = int(round(D * px_per_cm))

    sx, sy, valid_mask = compute_mapping_box(
        'Alas', config, px_w, px_h, px_per_cm,
        D, D, cx0, cy0, scale_cm_per_px
    )

    panel_img = render_panel(src_img.copy(), sx, sy)
    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    center_px = px_w // 2
    radius_px = int(round((D / 2.0) * px_per_cm))
    cv2.circle(panel_bin, (center_px, center_px), radius_px, 140, 1)

    mask_circle = np.zeros((px_h, px_w), dtype=np.uint8)
    cv2.circle(mask_circle, (center_px, center_px), radius_px - 1, 255, -1)
    panel_bin[mask_circle == 0] = 255

    dim_str = f"{format_num(D)}x{format_num(D)}"
    base_name = f"alas_lingkaran_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    cv2.imwrite(png_path, panel_bin)

    return {"side": "Alas", "label": "ALAS LINGKARAN", "png_path": png_path,
            "w_cm": D, "h_cm": D, "overlap_px": -1}


# ============================================================================
# 9. PDF HELPERS
# ============================================================================

def _pdf_cell_ln(pdf: "FPDF", w: float, h: float, text: str):
    if _FPDF_HAS_XPOS:
        pdf.cell(w, h, text, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    else:
        pdf.cell(w, h, text, ln=True)

def _draw_info_page(pdf: "FPDF", config: BoxConfig):
    pdf.add_page()
    margin = 15.0
    pdf.set_margins(margin, margin, margin)
    shape = config.shape

    # Judul
    pdf.set_font("Helvetica", style="B", size=16)
    title = "PANDUAN CETAK & PERAKITAN SILINDER" if shape == SHAPE_SILINDER else "PANDUAN CETAK & PERAKITAN BOX"
    _pdf_cell_ln(pdf, 0, 10, title)

    # Instruksi Umum
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "1. PENTING: SETTING PRINTER")
    pdf.set_font("Helvetica", size=10)
    _pdf_cell_ln(pdf, 0, 5, "   - Skala Cetak harus: 100% / Actual Size / Skala 1:1.")
    _pdf_cell_ln(pdf, 0, 5, "   - JANGAN gunakan fitur 'Fit to Page' atau 'Shrink to Fit'.")
    _pdf_cell_ln(pdf, 0, 5, "   - Gunakan kertas tebal (200 - 250 gsm) untuk hasil terbaik.")
    _pdf_cell_ln(pdf, 0, 10, "")

    # Kotak Kalibrasi
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "2. KOTAK KALIBRASI (WAJIB CEK)")
    
    current_y = pdf.get_y()
    pdf.rect(margin + 5, current_y, 50, 50)
    
    pdf.set_font("Helvetica", size=9)
    pdf.text(margin + 7, current_y + 24, "KOTAK KALIBRASI")
    pdf.text(margin + 7, current_y + 28, "Tepat 5 x 5 cm")
    
    pdf.set_y(current_y + 55)
    _pdf_cell_ln(pdf, 0, 5, "   Ukur kotak di atas menggunakan penggaris fisik.")
    _pdf_cell_ln(pdf, 0, 5, "   Lebar dan tinggi harus TEPAT 5 cm. Jika tidak, printer Anda meresize gambar.")
    _pdf_cell_ln(pdf, 0, 10, "")

    # Spesifikasi & Perakitan
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "3. INFO & LANGKAH PERAKITAN")

    if shape == SHAPE_SILINDER:
        N = config.num_segments
        D = config.diameter
        keliling = math.pi * D
        seg_arc = keliling / N
        
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, f"   Diameter     : {D} cm")
        _pdf_cell_ln(pdf, 0, 6, f"   Keliling       : {keliling:.1f} cm")
        _pdf_cell_ln(pdf, 0, 6, f"   Jml Segmen : {N} bagian (@ {seg_arc:.1f} cm)")
        _pdf_cell_ln(pdf, 0, 6, f"   Overlap Lem: {config.overlap_mm} mm")
        _pdf_cell_ln(pdf, 0, 6, "")
        
        pdf.set_font("Helvetica", style="B", size=10)
        _pdf_cell_ln(pdf, 0, 6, "   Urutan Sambungan:")
        pdf.set_font("Courier", size=10)
        seq = " -> ".join([f"Seg {i+1}" for i in range(N)]) + " -> Seg 1"
        if _FPDF_HAS_XPOS:
            pdf.multi_cell(0, 6, f"   {seq}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        else:
            pdf.multi_cell(0, 6, f"   {seq}")
        _pdf_cell_ln(pdf, 0, 4, "")
        
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, "   Langkah-langkah:")
        _pdf_cell_ln(pdf, 0, 6, "   a. Potong setiap segmen mengikuti garis tepi terluar (JANGAN potong area lem).")
        _pdf_cell_ln(pdf, 0, 6, "   b. Tekuk/roll setiap kertas agar melengkung secara natural.")
        _pdf_cell_ln(pdf, 0, 6, "   c. Olesi lem pada area bertanda 'LEM' (Sisi Kanan).")
        _pdf_cell_ln(pdf, 0, 6, "   d. Tempel sisi kiri segmen berikutnya tepat di garis batas overlap lem.")
        _pdf_cell_ln(pdf, 0, 6, "   e. Ulangi hingga segmen terakhir menyambung kembali ke Segmen 1.")
    else:
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, f"   Dimensi Ruang : {config.X} x {config.Y} x {config.Z} cm")
        _pdf_cell_ln(pdf, 0, 6, "   Susun panel-panel membentuk kotak (depan, belakang, atas, bawah, dst).")

def _draw_overlap_line_pdf(pdf: "FPDF", x_mm: float, y_mm: float, h_mm: float):
    pdf.set_draw_color(204, 0, 0)
    pdf.set_line_width(0.4)
    try:
        pdf.set_dash_pattern(dash=2, gap=1.5)
        pdf.line(x_mm, y_mm, x_mm, y_mm + h_mm)
        pdf.set_dash_pattern()
    except (AttributeError, TypeError):
        dash_mm = 2.0
        gap_mm = 1.5
        y = y_mm
        while y < y_mm + h_mm:
            y_end = min(y + dash_mm, y_mm + h_mm)
            pdf.line(x_mm, y, x_mm, y_end)
            y = y_end + gap_mm
    pdf.set_draw_color(0, 0, 0)
    pdf.set_line_width(0.2)

def build_pdf(results: List[Dict], out_dir: str, config: BoxConfig) -> Optional[str]:
    shape = config.shape
    print("[*] Merangkai PDF A4 (Skala 1:1)...")

    pdf = FPDF(orientation='L', unit='mm', format='A4')
    pdf.set_auto_page_break(auto=False)
    
    # 1. Halaman Info Khusus
    _draw_info_page(pdf, config)

    # 2. Halaman Panel (Margin tipis)
    page_w, page_h = 297.0, 210.0
    panel_margin = 5.0 # Margin tipis (5mm) untuk ruang potong maksimal
    gap_x = 5.0
    gap_y = 7.0
    
    px_per_cm = config.res_px_per_cm

    pdf.add_page()
    current_x = panel_margin
    current_y = panel_margin + 4.0 # Ruang untuk label teks
    row_max_h = 0

    for res in results:
        w_mm = res["w_cm"] * 10.0
        h_mm = res["h_cm"] * 10.0

        # Turun ke baris baru jika mentok ke kanan
        if current_x + w_mm > page_w - panel_margin:
            current_x = panel_margin
            current_y += row_max_h + gap_y + 4.0
            row_max_h = 0

        # Pindah halaman baru jika mentok ke bawah
        if current_y + h_mm > page_h - panel_margin:
            pdf.add_page()
            current_x = panel_margin
            current_y = panel_margin + 4.0
            row_max_h = 0

        # Tulis Label Minimalis di atas panel
        pdf.set_font("Helvetica", style="B", size=8)
        pdf.text(current_x, current_y - 1.5, res["label"])

        # Gambar Panel
        pdf.image(res["png_path"], x=current_x, y=current_y, w=w_mm, h=h_mm)
        pdf.rect(current_x, current_y, w_mm, h_mm)

        # Gambar penanda area lem (Jika ada)
        if res["overlap_px"] > 0:
            overlap_x_mm = current_x + (res["overlap_px"] / px_per_cm) * 10.0
            _draw_overlap_line_pdf(pdf, overlap_x_mm, current_y, h_mm)
            pdf.set_font("Helvetica", size=5)
            pdf.set_text_color(204, 0, 0)
            pdf.text(overlap_x_mm + 0.5, current_y + 3, "LEM")
            pdf.set_text_color(0, 0, 0)

        current_x += w_mm + gap_x
        row_max_h = max(row_max_h, h_mm)

    suffix = "silinder" if shape == SHAPE_SILINDER else "box"
    pdf_path = os.path.join(out_dir, f"cetak_panduan_{suffix}_A4_skala_1_1.pdf")
    pdf.output(pdf_path)
    print(f"  [+] PDF siap cetak: {pdf_path}")
    return pdf_path

def cleanup_old_files(out_dir: str):
    print("[*] Membersihkan file render lama...")
    for ext in ("*.png", "*.svg", "*.pdf"):
        for f in glob.glob(os.path.join(out_dir, ext)):
            try:
                os.remove(f)
            except Exception:
                pass


# ============================================================================
# 10. RICH HELPERS & PRINT
# ============================================================================

def print_config_summary(config: BoxConfig, panel_height_cm: float, items: List[str]):
    if HAS_RICH:
        table = Table(title="Konfigurasi", show_header=True, header_style="bold cyan")
        table.add_column("Parameter", style="bold")
        table.add_column("Nilai", justify="right")
        table.add_row("Gambar", os.path.basename(config.image_path))
        table.add_row("Bentuk", config.shape.upper())
        table.add_row("Tinggi Panel", f"{panel_height_cm} cm")
        table.add_row("Rasio Radius", f"{config.rasio_radius}")
        table.add_row("Output", config.out_dir)
        console.print(table)
    else:
        print(f"[*] Shape: {config.shape.upper()} | Output: {config.out_dir}")

def print_results_summary(results: List[Dict]):
    if HAS_RICH:
        table = Table(title="Hasil Render", show_header=True, header_style="bold green")
        table.add_column("Panel")
        table.add_column("Ukuran (cm)", justify="right")
        table.add_column("File")
        for r in results:
            table.add_row(
                r["side"],
                f"{format_num(r['w_cm'])} x {format_num(r['h_cm'])}",
                os.path.basename(r["png_path"]),
            )
        console.print(table)
    else:
        print("\n-- Hasil Render --")
        for r in results:
            print(f"  [OK] {r['side']:10s} | {format_num(r['w_cm']):6g} x {format_num(r['h_cm']):5g} cm | {os.path.basename(r['png_path'])}")


# ============================================================================
# 11. MESIN UTAMA
# ============================================================================

def run_engine(config: BoxConfig):
    errors = config.validate()
    if errors:
        for e in errors:
            print(f"[ERROR] {e}")
        return False

    src_img = cv2.imread(config.image_path, cv2.IMREAD_GRAYSCALE)
    if src_img is None:
        print(f"[ERROR] Gagal membaca gambar: {config.image_path}")
        return False

    h_src, w_src = src_img.shape
    os.makedirs(config.out_dir, exist_ok=True)
    cleanup_old_files(config.out_dir)

    cx0, cy0 = w_src / 2.0, h_src / 2.0
    scale_cm_per_px = config.source_size_cm / w_src

    if config.shape == SHAPE_BOX:
        tertinggi = hitung_tinggi_panel_box(config.Z, config.X, config.Y, config.rasio_radius)
        panel_height_cm = math.ceil(tertinggi)
        
        sides = ['Atas', 'Bawah', 'Kanan', 'Kiri']
        if config.include_alas:
            sides.append('Alas')

        print_config_summary(config, panel_height_cm, sides)
        print("[*] Render BOX (multi-threading)...")

        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(sides)) as executor:
            futures = {
                executor.submit(
                    proses_sisi_box, side, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, panel_height_cm, src_img
                ): side for side in sides
            }
            for future in concurrent.futures.as_completed(futures):
                side = futures[future]
                res = future.result()
                results.append(res)
                print(f"  [OK] Sisi {side} selesai")

        results.sort(key=lambda r: sides.index(r["side"]) if r["side"] in sides else 99)

    elif config.shape == SHAPE_SILINDER:
        tertinggi = hitung_tinggi_panel_silinder(config.Z, config.diameter, config.rasio_radius)
        panel_height_cm = math.ceil(tertinggi)

        items = [f"Seg {i+1}" for i in range(config.num_segments)]
        if config.include_alas:
            items.append("Alas Lingkaran")

        print_config_summary(config, panel_height_cm, items)
        print("[*] Render SILINDER (multi-threading)...")

        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=config.num_segments + 1) as executor:
            futures = {}
            for i in range(config.num_segments):
                fut = executor.submit(
                    proses_segmen_silinder, i, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, panel_height_cm, src_img
                )
                futures[fut] = f"seg_{i}"

            if config.include_alas:
                fut = executor.submit(
                    proses_alas_silinder, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, src_img
                )
                futures[fut] = "alas"

            for future in concurrent.futures.as_completed(futures):
                key = futures[future]
                res = future.result()
                results.append(res)
                if key.startswith("seg_"):
                    idx = int(key.split("_")[1])
                    print(f"  [OK] Segmen {idx + 1}/{config.num_segments} selesai")
                else:
                    print(f"  [OK] Alas lingkaran selesai")

        results.sort(key=lambda r: int(r["side"].split()[-1]) if r["side"].startswith("Seg") else 999)

    print_results_summary(results)
    build_pdf(results, config.out_dir, config)
    print(f"\nSelesai! Cek folder: {config.out_dir}")
    return True


# ============================================================================
# 12. MENU INTERAKTIF
# ============================================================================

def _make_float_validator(min_val: float, max_val: float = 1e6, name: str = "angka"):
    class FloatValidator(Validator):
        def validate(self, document):
            try:
                v = float(document.text)
                if v < min_val or v > max_val:
                    raise ValidationError(
                        message=f"{name} harus antara {min_val} dan {max_val}",
                        cursor_position=len(document.text),
                    )
            except ValueError:
                raise ValidationError(message=f"Masukkan {name} yang valid")
    return FloatValidator

def _make_int_validator(min_val: int, max_val: int, name: str = "angka"):
    class IntValidator(Validator):
        def validate(self, document):
            try:
                v = int(document.text)
                if v < min_val or v > max_val:
                    raise ValidationError(
                        message=f"{name} harus antara {min_val} dan {max_val}",
                        cursor_position=len(document.text),
                    )
            except ValueError:
                raise ValidationError(message=f"Masukkan {name} bulat")
    return IntValidator

def run_interactive_menu() -> Optional[BoxConfig]:
    if not HAS_QUESTIONARY:
        print("[INFO] 'questionary' tidak terinstall. Gunakan mode CLI (--help).")
        return None

    if HAS_RICH:
        console.print(Panel.fit(
            "[bold cyan]Shadow Art Pro v4.2[/bold cyan]\n"
            "[dim]Box + Silinder Inverse Shadow Projection[/dim]",
            border_style="cyan",
        ))

    FV = _make_float_validator
    IV = _make_int_validator

    shape = questionary.select(
        "Pilih bentuk:",
        choices=[
            questionary.Choice("Silinder (tabung melingkar)", value=SHAPE_SILINDER),
            questionary.Choice("Kotak (4 sisi datar)", value=SHAPE_BOX),
        ],
    ).ask()
    if shape is None: return None

    image_path = questionary.path(
        "Path ke gambar sumber (PNG/JPG):",
        validate=lambda t: os.path.isfile(t) or "File tidak ditemukan",
    ).ask()
    if image_path is None: return None

    Z = float(questionary.text("Tinggi (Z) [cm]:", default="10.0", validate=FV(0.1, 200)).ask() or 0)
    
    X, Y, diameter, num_segments, overlap_mm, thickness = 0.0, 0.0, 0.0, 4, 10.0, 0.0

    if shape == SHAPE_BOX:
        X = float(questionary.text("Panjang (X) [cm]:", default="12.0", validate=FV(0.1, 200)).ask() or 0)
        Y = float(questionary.text("Lebar (Y) [cm]:", default="16.0", validate=FV(0.1, 200)).ask() or 0)
    elif shape == SHAPE_SILINDER:
        diameter = float(questionary.text("Diameter [cm]:", default="12.0", validate=FV(0.5, 200)).ask() or 0)
        num_segments = int(questionary.text("Jumlah segmen:", default="4", validate=IV(2, 24)).ask() or 0)
        overlap_mm = float(questionary.text("Lebar overlap/lem [mm]:", default="10.0", validate=FV(0, 50)).ask() or 0)

    rasio = float(questionary.text("Rasio radius cahaya:", default="4.0", validate=FV(0.5, 100)).ask() or 0)
    res = int(questionary.text("Resolusi (px/cm) [50-300]:", default="100", validate=IV(10, 500)).ask() or 0)
    
    include_alas = questionary.confirm("Sertakan panel alas?", default=False).ask()
    source_size = float(questionary.text("Ukuran virtual sumber (cm):", default="80.0", validate=FV(1, 500)).ask() or 0)
    out_dir = questionary.text("Direktori output:", default="hasil_render").ask()

    return BoxConfig(
        image_path=image_path, Z=Z, X=X, Y=Y, rasio_radius=rasio,
        res_px_per_cm=res, thickness_mm=thickness, include_alas=include_alas,
        source_size_cm=source_size, out_dir=out_dir, shape=shape,
        diameter=diameter, num_segments=num_segments, overlap_mm=overlap_mm,
    )


def parse_cli_args() -> BoxConfig:
    parser = argparse.ArgumentParser(formatter_class=argparse.ArgumentDefaultsHelpFormatter)
    parser.add_argument("--image", required=True)
    parser.add_argument("--shape", choices=["box", "silinder"], default="box")
    parser.add_argument("--Z", type=float, default=10.0)
    parser.add_argument("--X", type=float, default=12.0)
    parser.add_argument("--Y", type=float, default=16.0)
    parser.add_argument("--diameter", type=float, default=12.0)
    parser.add_argument("--segmen", type=int, default=4)
    parser.add_argument("--overlap", type=float, default=10.0)
    parser.add_argument("--alas", action="store_true")
    parser.add_argument("--rasio-radius", type=float, default=4.0)
    parser.add_argument("--res", type=int, default=100)
    parser.add_argument("--source-size", type=float, default=80.0)
    parser.add_argument("--out", default="hasil_render")
    parser.add_argument("--cli", action="store_true")
    args = parser.parse_args()

    return BoxConfig(
        image_path=args.image, Z=args.Z, X=args.X, Y=args.Y,
        rasio_radius=args.rasio_radius, res_px_per_cm=args.res,
        thickness_mm=0.0, include_alas=args.alas,
        source_size_cm=args.source_size, out_dir=args.out,
        shape=args.shape, diameter=args.diameter,
        num_segments=args.segmen, overlap_mm=args.overlap,
    )

def main():
    force_cli = "--cli" in sys.argv or "--image" in sys.argv
    if force_cli:
        config = parse_cli_args()
    else:
        config = run_interactive_menu()
        if config is None: return
    success = run_engine(config)
    sys.exit(0 if success else 1)

if __name__ == "__main__":
    main()
# -*- coding: utf-8 -*-
"""
Shadow Art Pro v4.2 — High-Precision Inverse Shadow Projection Engine
Pembaruan v4.2:
  - Fix: Halaman 1 PDF dikhususkan murni untuk panduan & kalibrasi (Portrait).
  - Fix: Margin halaman panel PDF direduksi (5mm) untuk ruang potong maksimal (Landscape).
  - Fix: Labeling pada panel cetak dibuat minimalis dan rapi.
  - Fix: Deteksi kontras otomatis dengan metode Otsu Thresholding.
  - Fix: Validasi radius/zero-division menjadi hard-stop di awal.
  - Fix: Logika reduksi dimensi untuk ketebalan panel (Atas, Bawah, Alas).
"""

import os
import sys
import glob
import math
import argparse
import subprocess
import importlib
from dataclasses import dataclass
from typing import List, Dict, Tuple, Optional

# ============================================================================
# 0. DEPENDENCY CHECKER
# ============================================================================

DEPENDENCIES = [
    ("numpy",       "numpy",           True,  "Operasi array & vektor"),
    ("cv2",         "opencv-python",   True,  "Image processing & remap"),
    ("fpdf",        "fpdf2",           True,  "Generate PDF A4 skala 1:1"),
    ("questionary", "questionary",     False, "Menu interaktif (arrow-based)"),
    ("rich",        "rich",            False, "Tabel, panel, progress bar"),
]

def _check_module(import_name: str) -> bool:
    try:
        importlib.import_module(import_name)
        return True
    except ImportError:
        return False

def _pip_install(pip_name: str) -> bool:
    try:
        subprocess.check_call(
            [sys.executable, "-m", "pip", "install", pip_name],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        return True
    except subprocess.CalledProcessError:
        return False

def check_and_install_dependencies() -> bool:
    missing = [(imp, pip, wajib, desc)
               for imp, pip, wajib, desc in DEPENDENCIES
               if not _check_module(imp)]
    if not missing:
        return True

    print("=" * 65)
    print("  Dependency Checker - Shadow Art Pro v4.2")
    print("=" * 65)

    missing_wajib = [m for m in missing if m[2]]
    missing_ops   = [m for m in missing if not m[2]]

    if missing_wajib:
        print("\n  Library WAJIB yang belum terinstall:")
        for imp, pip, _, desc in missing_wajib:
            print(f"   - {pip:20s} -- {desc}")
    if missing_ops:
        print("\n  Library OPSIONAL yang belum terinstall:")
        for imp, pip, _, desc in missing_ops:
            print(f"   - {pip:20s} -- {desc}")

    all_missing = missing_wajib + missing_ops
    print(f"\nAkan menginstall {len(all_missing)} package via pip.")

    installed_ok = True
    for imp, pip_name, wajib, desc in all_missing:
        tag = "WAJIB" if wajib else "OPSIONAL"
        while True:
            answer = input(f"  Install '{pip_name}' [{tag}]? (Y/n): ").strip().lower()
            if answer in ("", "y", "yes"):
                print(f"    Installing {pip_name}...", end=" ", flush=True)
                if _pip_install(pip_name):
                    print("OK!")
                else:
                    print("\n    GAGAL! Sistem mungkin mengunci instalasi (PEP 668).")
                    print("    Saran: Jika di HP (Pydroid 3), install via menu 'Pip' di aplikasi.")
                    print("    Saran: Jika di PC Linux, gunakan Virtual Environment (venv).")
                    if wajib: installed_ok = False
                break
            elif answer in ("n", "no"):
                if wajib:
                    print(f"    '{pip_name}' WAJIB diperlukan.")
                    installed_ok = False
                else:
                    print("    Dilewati.")
                break
            else:
                print("    Ketik Y atau n.")

    print("=" * 65)
    return installed_ok


if not check_and_install_dependencies():
    print("\n[ERROR] Dependency wajib tidak terpenuhi.")
    sys.exit(1)


# ============================================================================
# 1. IMPORTS
# ============================================================================

import numpy as np
import cv2
import concurrent.futures
from fpdf import FPDF

try:
    from fpdf.enums import XPos, YPos
    _FPDF_HAS_XPOS = True
except ImportError:
    _FPDF_HAS_XPOS = False

try:
    import questionary
    from questionary import Validator, ValidationError
    HAS_QUESTIONARY = True
except ImportError:
    HAS_QUESTIONARY = False

try:
    from rich.console import Console
    from rich.panel import Panel
    from rich.table import Table
    HAS_RICH = True
    console = Console()
except ImportError:
    HAS_RICH = False
    class _DummyConsole:
        def print(self, *a, **k): print(*a)
    console = _DummyConsole()


# ============================================================================
# 2. KONSTANTA & KONFIGURASI
# ============================================================================

SHAPE_BOX = "box"
SHAPE_SILINDER = "silinder"

@dataclass
class BoxConfig:
    image_path: str
    Z: float
    X: float
    Y: float
    rasio_radius: float
    res_px_per_cm: int
    thickness_mm: float
    include_alas: bool
    source_size_cm: float
    out_dir: str
    shape: str = SHAPE_BOX
    diameter: float = 0.0
    num_segments: int = 4
    overlap_mm: float = 10.0

    def validate(self) -> List[str]:
        errors = []
        if not os.path.isfile(self.image_path):
            errors.append(f"File tidak ditemukan: {self.image_path}")
        if self.Z <= 0: errors.append("Z (tinggi) harus > 0")
        if self.rasio_radius <= 0: errors.append("rasio-radius harus > 0")
        if self.res_px_per_cm < 10: errors.append("Resolusi minimal 10 px/cm")
        if self.res_px_per_cm > 500: errors.append("Resolusi terlalu tinggi (>500)")
        if self.source_size_cm <= 0: errors.append("source-size harus > 0")
        if self.thickness_mm < 0: errors.append("thickness tidak boleh negatif")

        if self.shape == SHAPE_BOX:
            if self.X <= 0: errors.append("X harus > 0")
            if self.Y <= 0: errors.append("Y harus > 0")

        elif self.shape == SHAPE_SILINDER:
            if self.diameter <= 0: errors.append("Diameter harus > 0")
            if self.num_segments < 2: errors.append("Jumlah segmen minimal 2")
            if self.num_segments > 24: errors.append("Jumlah segmen maksimal 24")
            if self.overlap_mm < 0: errors.append("Overlap tidak boleh negatif")

            R_cyl = self.diameter / 2.0
            R_light = self.rasio_radius * self.Z
            
            if R_light <= R_cyl:
                errors.append(
                    f"Radius silinder ({R_cyl:.1f} cm) terlalu besar untuk radius cahaya ({R_light:.1f} cm). "
                    f"Tinggi panel akan menjadi 0. Perbesar rasio-radius atau perkecil diameter."
                )

            seg_w = (math.pi * self.diameter) / self.num_segments + self.overlap_mm / 10.0
            if seg_w > 27.0:
                errors.append(
                    f"Lebar segmen ({seg_w:.1f} cm) melebihi kertas A4 (27 cm). "
                    f"Tambah jumlah segmen atau kurangi diameter."
                )
        else:
            errors.append(f"Shape tidak dikenal: {self.shape}")

        return errors


# ============================================================================
# 3. UTILITY FUNCTIONS
# ============================================================================

def hitung_tinggi_panel_box(Z: float, X: float, Y: float, rasio_radius: float) -> float:
    R = rasio_radius * Z
    dX, dY = X / 2.0, Y / 2.0
    h_ab = Z * (1.0 - dY / R) if R > dY else 0.0
    h_kk = Z * (1.0 - dX / R) if R > dX else 0.0
    return max(h_ab, h_kk)


def hitung_tinggi_panel_silinder(Z: float, diameter: float, rasio_radius: float) -> float:
    R_cyl = diameter / 2.0
    R_light = rasio_radius * Z
    if R_light <= R_cyl:
        return 0.0
    return Z * (1.0 - R_cyl / R_light)


def contours_to_svg_path(contours, approx_epsilon_ratio=0.001) -> str:
    if not contours:
        return ""
    segments = []
    for c in contours:
        if len(c) < 3:
            continue
        epsilon = approx_epsilon_ratio * cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, epsilon, True)
        pts = approx.reshape(-1, 2)
        if len(pts) < 3:
            continue
        seg = f"M {pts[0][0]},{pts[0][1]} " + \
              " ".join(f"L {p[0]},{p[1]}" for p in pts[1:]) + " Z"
        segments.append(seg)
    return " ".join(segments)


def format_num(num: float) -> str:
    return f"{num:g}"


# ============================================================================
# 4. GEOMETRI — BOX
# ============================================================================

def compute_mapping_box(side: str, config: BoxConfig,
                        px_w: int, px_h: int, px_per_cm: float,
                        w_cm_nominal: float, panel_height_cm: float,
                        cx0: float, cy0: float, scale_cm_per_px: float
                        ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    PX, PY = np.meshgrid(np.arange(px_w), np.arange(px_h))

    if side == 'Alas':
        x_cm = (PX / px_per_cm) - (config.X / 2.0)
        y_cm = (config.Y / 2.0) - (PY / px_per_cm)
        sx = (x_cm / scale_cm_per_px) + cx0
        sy = cy0 - (y_cm / scale_cm_per_px)
        valid_mask = np.ones_like(sx, dtype=bool)
    else:
        g = (PX / px_per_cm) - (w_cm_nominal / 2.0)
        z_fisik = panel_height_cm - (PY / px_per_cm)
        k = 1.0 - (z_fisik / config.Z)
        valid_mask = k > 0

        tX = np.zeros_like(g)
        tY = np.zeros_like(g)

        if side == 'Atas':
            tX = np.where(valid_mask, g / k, 0)
            tY = np.where(valid_mask, (config.Y / 2.0) / k, 0)
        elif side == 'Bawah':
            tX = np.where(valid_mask, -g / k, 0)
            tY = np.where(valid_mask, (-config.Y / 2.0) / k, 0)
        elif side == 'Kanan':
            tX = np.where(valid_mask, (config.X / 2.0) / k, 0)
            tY = np.where(valid_mask, -g / k, 0)
        elif side == 'Kiri':
            tX = np.where(valid_mask, (-config.X / 2.0) / k, 0)
            tY = np.where(valid_mask, g / k, 0)

        sx = (tX / scale_cm_per_px) + cx0
        sy = cy0 - (tY / scale_cm_per_px)
        sx[~valid_mask] = -1
        sy[~valid_mask] = -1

    return sx, sy, valid_mask


# ============================================================================
# 5. GEOMETRI — SILINDER
# ============================================================================

def compute_mapping_silinder(seg_idx: int, config: BoxConfig,
                             px_w: int, px_h: int, px_per_cm: float,
                             panel_height_cm: float,
                             cx0: float, cy0: float, scale_cm_per_px: float
                             ) -> Tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    N = config.num_segments
    R = config.diameter / 2.0
    overlap_cm = config.overlap_mm / 10.0

    seg_angle = 2.0 * math.pi / N
    theta_start = seg_idx * seg_angle
    theta_end = (seg_idx + 1) * seg_angle

    overlap_angle = overlap_cm / R if R > 0 else 0
    theta_end_with_overlap = theta_end + overlap_angle

    PX, PY = np.meshgrid(np.arange(px_w), np.arange(px_h))
    theta_range = theta_end_with_overlap - theta_start
    theta = theta_start + (PX.astype(np.float64) / max(px_w - 1, 1)) * theta_range
    z_fisik = panel_height_cm - (PY.astype(np.float64) / px_per_cm)

    k = 1.0 - (z_fisik / config.Z)
    valid_mask = k > 0.001

    tX = np.where(valid_mask, R * np.cos(theta) / k, 0)
    tY = np.where(valid_mask, R * np.sin(theta) / k, 0)

    sx = (tX / scale_cm_per_px) + cx0
    sy = cy0 - (tY / scale_cm_per_px)
    sx[~valid_mask] = -1
    sy[~valid_mask] = -1

    main_arc_cm = R * seg_angle
    overlap_px_start = int(round(main_arc_cm * px_per_cm))

    return sx, sy, valid_mask, overlap_px_start


# ============================================================================
# 6. RENDERING & CROP
# ============================================================================

def render_panel(src_img: np.ndarray, sx: np.ndarray, sy: np.ndarray) -> np.ndarray:
    return cv2.remap(
        src_img, sx.astype(np.float32), sy.astype(np.float32),
        interpolation=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT, borderValue=255,
    )

def apply_thickness_inset(panel_img: np.ndarray, thickness_mm: float,
                          px_per_cm: float) -> Tuple[np.ndarray, float]:
    if thickness_mm <= 0:
        return panel_img, 0.0
    inset_px = int(round((thickness_mm / 10.0) * px_per_cm))
    if inset_px > 0 and inset_px * 2 < panel_img.shape[1]:
        panel_img = panel_img[:, inset_px:-inset_px]
        return panel_img, (thickness_mm * 2.0) / 10.0
    return panel_img, 0.0

def crop_thickness_all_sides(panel_img: np.ndarray, thickness_mm: float,
                             px_per_cm: float) -> Tuple[np.ndarray, float]:
    if thickness_mm <= 0:
        return panel_img, 0.0
    inset_px = int(round((thickness_mm / 10.0) * px_per_cm))
    if inset_px > 0 and inset_px * 2 < min(panel_img.shape[0], panel_img.shape[1]):
        panel_img = panel_img[inset_px:-inset_px, inset_px:-inset_px]
        return panel_img, (thickness_mm * 2.0) / 10.0
    return panel_img, 0.0

def draw_dashed_line_vertical(img: np.ndarray, x: int, h: int,
                              px_per_cm: float, color: int = 160):
    dash_px = max(4, int(round(0.3 * px_per_cm)))
    gap_px = max(3, int(round(0.2 * px_per_cm)))
    y = 0
    while y < h:
        y_end = min(y + dash_px, h)
        cv2.line(img, (x, y), (x, y_end), color, 1)
        y = y_end + gap_px


# ============================================================================
# 7. ORCHESTRATOR — BOX
# ============================================================================

def proses_sisi_box(side: str, config: BoxConfig,
                    w_src: int, h_src: int, cx0: float, cy0: float,
                    scale_cm_per_px: float, panel_height_cm: float,
                    src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    w_cm_nominal = config.X if side in ('Atas', 'Bawah', 'Alas') else config.Y
    h_cm_nominal = config.Y if side == 'Alas' else panel_height_cm

    px_w = int(round(w_cm_nominal * px_per_cm))
    px_h = int(round(h_cm_nominal * px_per_cm))

    sx, sy, valid_mask = compute_mapping_box(
        side, config, px_w, px_h, px_per_cm,
        w_cm_nominal, panel_height_cm, cx0, cy0, scale_cm_per_px
    )
    panel_img = render_panel(src_img, sx, sy)

    w_cm_final = w_cm_nominal
    h_cm_final = h_cm_nominal

    if side in ('Atas', 'Bawah', 'Alas'):
        # Atas, Bawah, Alas dikurangi ketebalannya dari 4 arah
        panel_img, reduction = crop_thickness_all_sides(panel_img, config.thickness_mm, px_per_cm)
        w_cm_final -= reduction
        h_cm_final -= reduction
        px_w, px_h = panel_img.shape[1], panel_img.shape[0]
    else:
        # Sisi tegak (Kanan, Kiri) hanya dipotong lebar kir-kanannya
        panel_img, reduction = apply_thickness_inset(panel_img, config.thickness_mm, px_per_cm)
        w_cm_final -= reduction
        px_w = panel_img.shape[1]

    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    dim_str = f"{format_num(w_cm_final)}x{format_num(h_cm_final)}"
    base_name = f"panel_{side.lower()}_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    svg_path = os.path.join(config.out_dir, f"{base_name}.svg")

    cv2.imwrite(png_path, panel_bin)

    contours, _ = cv2.findContours(
        cv2.bitwise_not(panel_bin), cv2.RETR_TREE, cv2.CHAIN_APPROX_TC89_L1
    )
    svg_path_d = contours_to_svg_path(contours)

    svg_string = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" '
        f'viewBox="0 0 {px_w} {px_h}" '
        f'width="{w_cm_final}cm" height="{h_cm_final}cm">\n'
        '  <rect width="100%" height="100%" fill="#ffffff"/>\n'
        f'  <path d="{svg_path_d}" fill="#14171c" stroke="none" fill-rule="evenodd"/>\n'
        '</svg>'
    )
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(svg_string)

    return {"side": side, "label": side.upper(), "png_path": png_path,
            "w_cm": w_cm_final, "h_cm": h_cm_final, "overlap_px": -1}


# ============================================================================
# 8. ORCHESTRATOR — SILINDER
# ============================================================================

def proses_segmen_silinder(seg_idx: int, config: BoxConfig,
                           w_src: int, h_src: int, cx0: float, cy0: float,
                           scale_cm_per_px: float, panel_height_cm: float,
                           src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    R = config.diameter / 2.0
    overlap_cm = config.overlap_mm / 10.0

    seg_angle = 2.0 * math.pi / config.num_segments
    main_arc_cm = R * seg_angle
    total_w_cm = main_arc_cm + overlap_cm
    h_cm_nominal = panel_height_cm

    px_w = int(round(total_w_cm * px_per_cm))
    px_h = int(round(h_cm_nominal * px_per_cm))

    sx, sy, valid_mask, overlap_px_start = compute_mapping_silinder(
        seg_idx, config, px_w, px_h, px_per_cm,
        panel_height_cm, cx0, cy0, scale_cm_per_px
    )

    panel_img = render_panel(src_img, sx, sy)
    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    has_overlap = config.overlap_mm > 0 and overlap_px_start < px_w
    if has_overlap:
        panel_bin[:, overlap_px_start:] = 255
        draw_dashed_line_vertical(panel_bin, overlap_px_start, px_h, px_per_cm, color=140)

    seg_label = f"seg{seg_idx + 1:02d}"
    dim_str = f"{format_num(main_arc_cm)}x{format_num(h_cm_nominal)}"
    base_name = f"silinder_{seg_label}_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    svg_path = os.path.join(config.out_dir, f"{base_name}.svg")

    cv2.imwrite(png_path, panel_bin)

    panel_main_only = panel_bin.copy()
    if has_overlap:
        panel_main_only[:, overlap_px_start:] = 255

    contours, _ = cv2.findContours(
        cv2.bitwise_not(panel_main_only), cv2.RETR_TREE, cv2.CHAIN_APPROX_TC89_L1
    )
    svg_path_d = contours_to_svg_path(contours)

    overlap_svg = ""
    if has_overlap:
        overlap_svg = (
            f'  <line x1="{overlap_px_start}" y1="0" x2="{overlap_px_start}" y2="{px_h}" '
            f'stroke="#cc0000" stroke-width="1.5" stroke-dasharray="6,3"/>\n'
        )

    svg_string = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" '
        f'viewBox="0 0 {px_w} {px_h}" width="{total_w_cm}cm" height="{h_cm_nominal}cm">\n'
        '  <rect width="100%" height="100%" fill="#ffffff"/>\n'
        f'  <path d="{svg_path_d}" fill="#14171c" stroke="none" fill-rule="evenodd"/>\n'
        f'{overlap_svg}'
        '</svg>'
    )
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(svg_string)

    return {
        "side": f"Seg {seg_idx + 1}",
        "label": f"SEG {seg_idx + 1}",
        "png_path": png_path,
        "w_cm": total_w_cm,
        "h_cm": h_cm_nominal,
        "overlap_px": overlap_px_start if has_overlap else -1,
    }


def proses_alas_silinder(config: BoxConfig,
                         w_src: int, h_src: int, cx0: float, cy0: float,
                         scale_cm_per_px: float, src_img: np.ndarray) -> Dict:
    px_per_cm = config.res_px_per_cm
    
    # Kurangi diameter dengan 2x ketebalan panel (kiri-kanan)
    D_final = config.diameter - ((config.thickness_mm * 2.0) / 10.0)
    if D_final <= 0: 
        D_final = config.diameter # Fallback jika ketebalan tidak masuk akal

    px_w = int(round(D_final * px_per_cm))
    px_h = int(round(D_final * px_per_cm))

    # Perhitungan mapping khusus lingkaran (dari tengah pusat)
    PX, PY = np.meshgrid(np.arange(px_w), np.arange(px_h))
    x_cm = (PX / px_per_cm) - (D_final / 2.0)
    y_cm = (D_final / 2.0) - (PY / px_per_cm)
    
    sx = (x_cm / scale_cm_per_px) + cx0
    sy = cy0 - (y_cm / scale_cm_per_px)

    panel_img = render_panel(src_img, sx, sy)
    _, panel_bin = cv2.threshold(panel_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

    center_px = px_w // 2
    radius_px = int(round((D_final / 2.0) * px_per_cm))
    
    # Gambar border lingkaran untuk dipotong
    cv2.circle(panel_bin, (center_px, center_px), radius_px, 140, 1)

    # Masking bagian luar lingkaran agar menjadi putih/transparan
    mask_circle = np.zeros((px_h, px_w), dtype=np.uint8)
    cv2.circle(mask_circle, (center_px, center_px), radius_px - 1, 255, -1)
    panel_bin[mask_circle == 0] = 255

    dim_str = f"{format_num(D_final)}x{format_num(D_final)}"
    base_name = f"alas_lingkaran_{dim_str}cm"
    png_path = os.path.join(config.out_dir, f"{base_name}.png")
    cv2.imwrite(png_path, panel_bin)

    return {"side": "Alas", "label": "ALAS LINGKARAN", "png_path": png_path,
            "w_cm": D_final, "h_cm": D_final, "overlap_px": -1}


# ============================================================================
# 9. PDF HELPERS
# ============================================================================

def _pdf_cell_ln(pdf: "FPDF", w: float, h: float, text: str):
    if _FPDF_HAS_XPOS:
        pdf.cell(w, h, text, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    else:
        pdf.cell(w, h, text, ln=True)

def _draw_info_page(pdf: "FPDF", config: BoxConfig):
    pdf.add_page(orientation='P') # Halaman Info menjadi Portrait
    margin = 15.0
    pdf.set_margins(margin, margin, margin)
    shape = config.shape

    # Judul
    pdf.set_font("Helvetica", style="B", size=16)
    title = "PANDUAN CETAK & PERAKITAN SILINDER" if shape == SHAPE_SILINDER else "PANDUAN CETAK & PERAKITAN BOX"
    _pdf_cell_ln(pdf, 0, 10, title)

    # Instruksi Umum
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "1. PENTING: SETTING PRINTER")
    pdf.set_font("Helvetica", size=10)
    _pdf_cell_ln(pdf, 0, 5, "   - Skala Cetak harus: 100% / Actual Size / Skala 1:1.")
    _pdf_cell_ln(pdf, 0, 5, "   - JANGAN gunakan fitur 'Fit to Page' atau 'Shrink to Fit'.")
    _pdf_cell_ln(pdf, 0, 5, "   - Gunakan kertas tebal (200 - 250 gsm) untuk hasil terbaik.")
    _pdf_cell_ln(pdf, 0, 10, "")

    # Kotak Kalibrasi
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "2. KOTAK KALIBRASI (WAJIB CEK)")
    
    current_y = pdf.get_y()
    pdf.rect(margin + 5, current_y, 50, 50)
    
    pdf.set_font("Helvetica", size=9)
    pdf.text(margin + 7, current_y + 24, "KOTAK KALIBRASI")
    pdf.text(margin + 7, current_y + 28, "Tepat 5 x 5 cm")
    
    pdf.set_y(current_y + 55)
    _pdf_cell_ln(pdf, 0, 5, "   Ukur kotak di atas menggunakan penggaris fisik.")
    _pdf_cell_ln(pdf, 0, 5, "   Lebar dan tinggi harus TEPAT 5 cm. Jika tidak, printer Anda meresize gambar.")
    _pdf_cell_ln(pdf, 0, 10, "")

    # Spesifikasi & Perakitan
    pdf.set_font("Helvetica", style="B", size=10)
    _pdf_cell_ln(pdf, 0, 7, "3. INFO & LANGKAH PERAKITAN")

    if shape == SHAPE_SILINDER:
        N = config.num_segments
        D = config.diameter
        keliling = math.pi * D
        seg_arc = keliling / N
        
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, f"   Diameter     : {D} cm")
        _pdf_cell_ln(pdf, 0, 6, f"   Keliling       : {keliling:.1f} cm")
        _pdf_cell_ln(pdf, 0, 6, f"   Jml Segmen : {N} bagian (@ {seg_arc:.1f} cm)")
        _pdf_cell_ln(pdf, 0, 6, f"   Overlap Lem: {config.overlap_mm} mm")
        _pdf_cell_ln(pdf, 0, 6, f"   Ketebalan    : {config.thickness_mm} mm")
        _pdf_cell_ln(pdf, 0, 6, "")
        
        pdf.set_font("Helvetica", style="B", size=10)
        _pdf_cell_ln(pdf, 0, 6, "   Urutan Sambungan:")
        pdf.set_font("Courier", size=10)
        seq = " -> ".join([f"Seg {i+1}" for i in range(N)]) + " -> Seg 1"
        if _FPDF_HAS_XPOS:
            pdf.multi_cell(0, 6, f"   {seq}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        else:
            pdf.multi_cell(0, 6, f"   {seq}")
        _pdf_cell_ln(pdf, 0, 4, "")
        
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, "   Langkah-langkah:")
        _pdf_cell_ln(pdf, 0, 6, "   a. Potong setiap segmen mengikuti garis tepi terluar (JANGAN potong area lem).")
        _pdf_cell_ln(pdf, 0, 6, "   b. Tekuk/roll setiap kertas agar melengkung secara natural.")
        _pdf_cell_ln(pdf, 0, 6, "   c. Olesi lem pada area bertanda 'LEM' (Sisi Kanan).")
        _pdf_cell_ln(pdf, 0, 6, "   d. Tempel sisi kiri segmen berikutnya tepat di garis batas overlap lem.")
        _pdf_cell_ln(pdf, 0, 6, "   e. Ulangi hingga segmen terakhir menyambung kembali ke Segmen 1.")
    else:
        pdf.set_font("Helvetica", size=10)
        _pdf_cell_ln(pdf, 0, 6, f"   Dimensi Ruang : {config.X} x {config.Y} x {config.Z} cm")
        _pdf_cell_ln(pdf, 0, 6, f"   Ketebalan     : {config.thickness_mm} mm")
        _pdf_cell_ln(pdf, 0, 6, "   Susun panel-panel membentuk kotak (depan, belakang, atas, bawah, dst).")

def _draw_overlap_line_pdf(pdf: "FPDF", x_mm: float, y_mm: float, h_mm: float):
    pdf.set_draw_color(204, 0, 0)
    pdf.set_line_width(0.4)
    try:
        pdf.set_dash_pattern(dash=2, gap=1.5)
        pdf.line(x_mm, y_mm, x_mm, y_mm + h_mm)
        pdf.set_dash_pattern()
    except (AttributeError, TypeError):
        dash_mm = 2.0
        gap_mm = 1.5
        y = y_mm
        while y < y_mm + h_mm:
            y_end = min(y + dash_mm, y_mm + h_mm)
            pdf.line(x_mm, y, x_mm, y_end)
            y = y_end + gap_mm
    pdf.set_draw_color(0, 0, 0)
    pdf.set_line_width(0.2)

def build_pdf(results: List[Dict], out_dir: str, config: BoxConfig) -> Optional[str]:
    shape = config.shape
    print("[*] Merangkai PDF A4 (Skala 1:1)...")

    pdf = FPDF(orientation='L', unit='mm', format='A4')
    pdf.set_auto_page_break(auto=False)
    
    # 1. Halaman Info Khusus (Akan jadi Portrait)
    _draw_info_page(pdf, config)

    # 2. Halaman Panel (Margin tipis)
    page_w, page_h = 297.0, 210.0
    panel_margin = 5.0 # Margin tipis (5mm) untuk ruang potong maksimal
    gap_x = 5.0
    gap_y = 7.0
    
    px_per_cm = config.res_px_per_cm

    pdf.add_page(orientation='L') # Halaman panel dikembalikan ke Landscape
    current_x = panel_margin
    current_y = panel_margin + 4.0 # Ruang untuk label teks
    row_max_h = 0

    for res in results:
        w_mm = res["w_cm"] * 10.0
        h_mm = res["h_cm"] * 10.0

        # Turun ke baris baru jika mentok ke kanan
        if current_x + w_mm > page_w - panel_margin:
            current_x = panel_margin
            current_y += row_max_h + gap_y + 4.0
            row_max_h = 0

        # Pindah halaman baru jika mentok ke bawah
        if current_y + h_mm > page_h - panel_margin:
            pdf.add_page(orientation='L')
            current_x = panel_margin
            current_y = panel_margin + 4.0
            row_max_h = 0

        # Tulis Label Minimalis di atas panel
        pdf.set_font("Helvetica", style="B", size=8)
        pdf.text(current_x, current_y - 1.5, res["label"])

        # Gambar Panel
        pdf.image(res["png_path"], x=current_x, y=current_y, w=w_mm, h=h_mm)
        
        # Gambar kotak pembatas, kecuali jika ini alas silinder
        is_cylinder_base = (shape == SHAPE_SILINDER and res["side"] == "Alas")
        if not is_cylinder_base:
            pdf.rect(current_x, current_y, w_mm, h_mm)

        # Gambar penanda area lem (Jika ada)
        if res["overlap_px"] > 0:
            overlap_x_mm = current_x + (res["overlap_px"] / px_per_cm) * 10.0
            _draw_overlap_line_pdf(pdf, overlap_x_mm, current_y, h_mm)
            pdf.set_font("Helvetica", size=5)
            pdf.set_text_color(204, 0, 0)
            pdf.text(overlap_x_mm + 0.5, current_y + 3, "LEM")
            pdf.set_text_color(0, 0, 0)

        current_x += w_mm + gap_x
        row_max_h = max(row_max_h, h_mm)

    suffix = "silinder" if shape == SHAPE_SILINDER else "box"
    pdf_path = os.path.join(out_dir, f"cetak_panduan_{suffix}_A4_skala_1_1.pdf")
    pdf.output(pdf_path)
    print(f"  [+] PDF siap cetak: {pdf_path}")
    return pdf_path

def cleanup_old_files(out_dir: str):
    print("[*] Membersihkan file render lama...")
    for ext in ("*.png", "*.svg", "*.pdf"):
        for f in glob.glob(os.path.join(out_dir, ext)):
            try:
                os.remove(f)
            except Exception:
                pass


# ============================================================================
# 10. RICH HELPERS & PRINT
# ============================================================================

def print_config_summary(config: BoxConfig, panel_height_cm: float, items: List[str]):
    if HAS_RICH:
        table = Table(title="Konfigurasi", show_header=True, header_style="bold cyan")
        table.add_column("Parameter", style="bold")
        table.add_column("Nilai", justify="right")
        table.add_row("Gambar", os.path.basename(config.image_path))
        table.add_row("Bentuk", config.shape.upper())
        table.add_row("Tinggi Panel", f"{panel_height_cm} cm")
        table.add_row("Ketebalan", f"{config.thickness_mm} mm")
        table.add_row("Rasio Radius", f"{config.rasio_radius}")
        table.add_row("Output", config.out_dir)
        console.print(table)
    else:
        print(f"[*] Shape: {config.shape.upper()} | Output: {config.out_dir}")

def print_results_summary(results: List[Dict]):
    if HAS_RICH:
        table = Table(title="Hasil Render", show_header=True, header_style="bold green")
        table.add_column("Panel")
        table.add_column("Ukuran (cm)", justify="right")
        table.add_column("File")
        for r in results:
            table.add_row(
                r["side"],
                f"{format_num(r['w_cm'])} x {format_num(r['h_cm'])}",
                os.path.basename(r["png_path"]),
            )
        console.print(table)
    else:
        print("\n-- Hasil Render --")
        for r in results:
            print(f"  [OK] {r['side']:10s} | {format_num(r['w_cm']):6g} x {format_num(r['h_cm']):5g} cm | {os.path.basename(r['png_path'])}")


# ============================================================================
# 11. MESIN UTAMA
# ============================================================================

def run_engine(config: BoxConfig):
    errors = config.validate()
    if errors:
        for e in errors:
            print(f"[ERROR] {e}")
        return False

    src_img = cv2.imread(config.image_path, cv2.IMREAD_GRAYSCALE)
    if src_img is None:
        print(f"[ERROR] Gagal membaca gambar: {config.image_path}")
        return False

    h_src, w_src = src_img.shape
    os.makedirs(config.out_dir, exist_ok=True)
    cleanup_old_files(config.out_dir)

    cx0, cy0 = w_src / 2.0, h_src / 2.0
    scale_cm_per_px = config.source_size_cm / w_src

    if config.shape == SHAPE_BOX:
        tertinggi = hitung_tinggi_panel_box(config.Z, config.X, config.Y, config.rasio_radius)
        panel_height_cm = math.ceil(tertinggi)
        
        sides = ['Atas', 'Bawah', 'Kanan', 'Kiri']
        if config.include_alas:
            sides.append('Alas')

        print_config_summary(config, panel_height_cm, sides)
        print("[*] Render BOX (multi-threading)...")

        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(sides)) as executor:
            futures = {
                executor.submit(
                    proses_sisi_box, side, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, panel_height_cm, src_img
                ): side for side in sides
            }
            for future in concurrent.futures.as_completed(futures):
                side = futures[future]
                res = future.result()
                results.append(res)
                print(f"  [OK] Sisi {side} selesai")

        results.sort(key=lambda r: sides.index(r["side"]) if r["side"] in sides else 99)

    elif config.shape == SHAPE_SILINDER:
        tertinggi = hitung_tinggi_panel_silinder(config.Z, config.diameter, config.rasio_radius)
        panel_height_cm = math.ceil(tertinggi)

        items = [f"Seg {i+1}" for i in range(config.num_segments)]
        if config.include_alas:
            items.append("Alas Lingkaran")

        print_config_summary(config, panel_height_cm, items)
        print("[*] Render SILINDER (multi-threading)...")

        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=config.num_segments + 1) as executor:
            futures = {}
            for i in range(config.num_segments):
                fut = executor.submit(
                    proses_segmen_silinder, i, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, panel_height_cm, src_img
                )
                futures[fut] = f"seg_{i}"

            if config.include_alas:
                fut = executor.submit(
                    proses_alas_silinder, config, w_src, h_src, cx0, cy0,
                    scale_cm_per_px, src_img
                )
                futures[fut] = "alas"

            for future in concurrent.futures.as_completed(futures):
                key = futures[future]
                res = future.result()
                results.append(res)
                if key.startswith("seg_"):
                    idx = int(key.split("_")[1])
                    print(f"  [OK] Segmen {idx + 1}/{config.num_segments} selesai")
                else:
                    print(f"  [OK] Alas lingkaran selesai")

        results.sort(key=lambda r: int(r["side"].split()[-1]) if r["side"].startswith("Seg") else 999)

    print_results_summary(results)
    build_pdf(results, config.out_dir, config)
    print(f"\nSelesai! Cek folder: {config.out_dir}")
    return True


# ============================================================================
# 12. MENU INTERAKTIF
# ============================================================================

def _make_float_validator(min_val: float, max_val: float = 1e6, name: str = "angka"):
    class FloatValidator(Validator):
        def validate(self, document):
            try:
                v = float(document.text)
                if v < min_val or v > max_val:
                    raise ValidationError(
                        message=f"{name} harus antara {min_val} dan {max_val}",
                        cursor_position=len(document.text),
                    )
            except ValueError:
                raise ValidationError(message=f"Masukkan {name} yang valid")
    return FloatValidator

def _make_int_validator(min_val: int, max_val: int, name: str = "angka"):
    class IntValidator(Validator):
        def validate(self, document):
            try:
                v = int(document.text)
                if v < min_val or v > max_val:
                    raise ValidationError(
                        message=f"{name} harus antara {min_val} dan {max_val}",
                        cursor_position=len(document.text),
                    )
            except ValueError:
                raise ValidationError(message=f"Masukkan {name} bulat")
    return IntValidator

def run_interactive_menu() -> Optional[BoxConfig]:
    if not HAS_QUESTIONARY:
        print("[INFO] 'questionary' tidak terinstall. Gunakan mode CLI (--help).")
        return None

    if HAS_RICH:
        console.print(Panel.fit(
            "[bold cyan]Shadow Art Pro v4.2[/bold cyan]\n"
            "[dim]Box + Silinder Inverse Shadow Projection[/dim]",
            border_style="cyan",
        ))

    FV = _make_float_validator
    IV = _make_int_validator

    shape = questionary.select(
        "Pilih bentuk:",
        choices=[
            questionary.Choice("Silinder (tabung melingkar)", value=SHAPE_SILINDER),
            questionary.Choice("Kotak (4 sisi datar)", value=SHAPE_BOX),
        ],
    ).ask()
    if shape is None: return None

    image_path = questionary.path(
        "Path ke gambar sumber (PNG/JPG):",
        validate=lambda t: os.path.isfile(t) or "File tidak ditemukan",
    ).ask()
    if image_path is None: return None

    Z = float(questionary.text("Tinggi (Z) [cm]:", default="10.0", validate=FV(0.1, 200)).ask() or 0)
    
    X, Y, diameter, num_segments, overlap_mm = 0.0, 0.0, 0.0, 4, 10.0

    if shape == SHAPE_BOX:
        X = float(questionary.text("Panjang (X) [cm]:", default="12.0", validate=FV(0.1, 200)).ask() or 0)
        Y = float(questionary.text("Lebar (Y) [cm]:", default="16.0", validate=FV(0.1, 200)).ask() or 0)
    elif shape == SHAPE_SILINDER:
        diameter = float(questionary.text("Diameter [cm]:", default="12.0", validate=FV(0.5, 200)).ask() or 0)
        num_segments = int(questionary.text("Jumlah segmen:", default="4", validate=IV(2, 24)).ask() or 0)
        overlap_mm = float(questionary.text("Lebar overlap/lem [mm]:", default="10.0", validate=FV(0, 50)).ask() or 0)

    thickness = float(questionary.text("Ketebalan bahan [mm] (Ketik 0 jika kertas biasa):", default="0.0", validate=FV(0, 100)).ask() or 0)
    rasio = float(questionary.text("Rasio radius cahaya:", default="4.0", validate=FV(0.5, 100)).ask() or 0)
    res = int(questionary.text("Resolusi (px/cm) [50-300]:", default="100", validate=IV(10, 500)).ask() or 0)
    
    include_alas = questionary.confirm("Sertakan panel alas?", default=False).ask()
    source_size = float(questionary.text("Ukuran virtual sumber (cm):", default="80.0", validate=FV(1, 500)).ask() or 0)
    out_dir = questionary.text("Direktori output:", default="hasil_render").ask()

    return BoxConfig(
        image_path=image_path, Z=Z, X=X, Y=Y, rasio_radius=rasio,
        res_px_per_cm=res, thickness_mm=thickness, include_alas=include_alas,
        source_size_cm=source_size, out_dir=out_dir, shape=shape,
        diameter=diameter, num_segments=num_segments, overlap_mm=overlap_mm,
    )


def parse_cli_args() -> BoxConfig:
    parser = argparse.ArgumentParser(formatter_class=argparse.ArgumentDefaultsHelpFormatter)
    parser.add_argument("--image", required=True)
    parser.add_argument("--shape", choices=["box", "silinder"], default="box")
    parser.add_argument("--Z", type=float, default=10.0)
    parser.add_argument("--X", type=float, default=12.0)
    parser.add_argument("--Y", type=float, default=16.0)
    parser.add_argument("--diameter", type=float, default=12.0)
    parser.add_argument("--segmen", type=int, default=4)
    parser.add_argument("--overlap", type=float, default=10.0)
    parser.add_argument("--thickness", type=float, default=0.0)
    parser.add_argument("--alas", action="store_true")
    parser.add_argument("--rasio-radius", type=float, default=4.0)
    parser.add_argument("--res", type=int, default=100)
    parser.add_argument("--source-size", type=float, default=80.0)
    parser.add_argument("--out", default="hasil_render")
    parser.add_argument("--cli", action="store_true")
    args = parser.parse_args()

    return BoxConfig(
        image_path=args.image, Z=args.Z, X=args.X, Y=args.Y,
        rasio_radius=args.rasio_radius, res_px_per_cm=args.res,
        thickness_mm=args.thickness, include_alas=args.alas,
        source_size_cm=args.source_size, out_dir=args.out,
        shape=args.shape, diameter=args.diameter,
        num_segments=args.segmen, overlap_mm=args.overlap,
    )

def main():
    force_cli = "--cli" in sys.argv or "--image" in sys.argv
    if force_cli:
        config = parse_cli_args()
    else:
        config = run_interactive_menu()
        if config is None: return
    success = run_engine(config)
    sys.exit(0 if success else 1)

if __name__ == "__main__":
    main()
