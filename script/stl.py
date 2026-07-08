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
import uuid
import math
import logging
import argparse
import datetime
import traceback
import subprocess
import importlib
from dataclasses import dataclass
from typing import List, Dict, Tuple, Optional

# ============================================================================
# 0. LOGGING
# ============================================================================
# Modul ini TIDAK boleh punya side-effect saat di-import (agar bisa di-test
# atau dipakai sebagai library). Semua aksi (cek dependency, render, dst)
# hanya berjalan lewat main() / run_engine().

log = logging.getLogger("shadow_art_pro")


def setup_logging(verbose: bool = False, log_file: Optional[str] = None) -> None:
    level = logging.DEBUG if verbose else logging.INFO
    log.setLevel(level)
    log.handlers.clear()

    fmt = logging.Formatter("%(message)s")
    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(fmt)
    log.addHandler(console)

    if log_file:
        file_fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")
        fh = logging.FileHandler(log_file, encoding="utf-8")
        fh.setFormatter(file_fmt)
        fh.setLevel(logging.DEBUG)
        log.addHandler(fh)


# ============================================================================
# 0b. DEPENDENCY CHECKER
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

def check_and_install_dependencies(auto_yes: bool = False) -> bool:
    """Cek dependency wajib/opsional. Jika auto_yes=True (atau stdin bukan
    TTY, misal dijalankan dari script/CI), semua package WAJIB diinstall
    otomatis tanpa prompt agar tidak hang di lingkungan non-interaktif."""
    missing = [(imp, pip, wajib, desc)
               for imp, pip, wajib, desc in DEPENDENCIES
               if not _check_module(imp)]
    if not missing:
        return True

    non_interactive = auto_yes or not sys.stdin.isatty()

    log.info("=" * 65)
    log.info("  Dependency Checker - Shadow Art Pro")
    log.info("=" * 65)

    missing_wajib = [m for m in missing if m[2]]
    missing_ops   = [m for m in missing if not m[2]]

    if missing_wajib:
        log.info("\n  Library WAJIB yang belum terinstall:")
        for imp, pip, _, desc in missing_wajib:
            log.info(f"   - {pip:20s} -- {desc}")
    if missing_ops:
        log.info("\n  Library OPSIONAL yang belum terinstall:")
        for imp, pip, _, desc in missing_ops:
            log.info(f"   - {pip:20s} -- {desc}")

    all_missing = missing_wajib + missing_ops
    log.info(f"\nAkan menginstall {len(all_missing)} package via pip.")

    installed_ok = True
    for imp, pip_name, wajib, desc in all_missing:
        tag = "WAJIB" if wajib else "OPSIONAL"

        if non_interactive:
            # Mode otomatis: install semua WAJIB, lewati OPSIONAL diam-diam
            # kecuali auto_yes eksplisit diminta user.
            do_install = wajib or auto_yes
            if not do_install:
                log.info(f"    [{tag}] '{pip_name}' dilewati (mode non-interaktif).")
                continue
        else:
            while True:
                answer = input(f"  Install '{pip_name}' [{tag}]? (Y/n): ").strip().lower()
                if answer in ("", "y", "yes"):
                    do_install = True
                    break
                elif answer in ("n", "no"):
                    do_install = False
                    break
                else:
                    log.info("    Ketik Y atau n.")

        if not do_install:
            if wajib:
                log.error(f"    '{pip_name}' WAJIB diperlukan.")
                installed_ok = False
            else:
                log.info("    Dilewati.")
            continue

        log.info(f"    Installing {pip_name}...")
        if _pip_install(pip_name):
            log.info("    OK!")
        else:
            log.error("    GAGAL! Sistem mungkin mengunci instalasi (PEP 668).")
            log.error("    Saran: Jika di HP (Pydroid 3), install via menu 'Pip' di aplikasi.")
            log.error("    Saran: Jika di PC Linux, gunakan Virtual Environment (venv).")
            if wajib:
                installed_ok = False

    log.info("=" * 65)
    return installed_ok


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


def generate_output_dir(base_dir: str = "hasil_render") -> str:
    """Buat nama folder output yang unik & aman (timestamp + random hex),
    TIDAK pernah berasal dari input bebas pengguna. Ini mencegah path
    traversal/collision dan memastikan setiap render punya folder sendiri
    sehingga tidak perlu menghapus file lama milik render sebelumnya."""
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    token = uuid.uuid4().hex[:8]
    folder_name = f"render_{stamp}_{token}"
    full_path = os.path.join(base_dir, folder_name)
    os.makedirs(full_path, exist_ok=True)
    return full_path

@dataclass
class ProjectConfig:
    image_path: str
    Z: float
    X: float
    Y: float
    rasio_radius: float
    res_px_per_cm: int
    thickness_mm: float
    include_alas: bool
    source_size_cm: float
    shape: str = SHAPE_BOX
    diameter: float = 0.0
    num_segments: int = 4
    overlap_mm: float = 10.0
    include_stand: bool = True
    stand_lid_thickness_mm: float = 3.0
    stand_compartment_wall_mm: float = 2.0
    stand_pole_od_mm: float = 8.0
    stand_pole_id_mm: float = 4.0
    stand_compartment_height_mm: float = 20.0
    stand_include_panels: bool = True
    stand_panel_wall_mm: float = 1.6
    stand_panel_resolution_px_cm: float = 8.0
    out_dir_base: str = "hasil_render"
    out_dir: str = ""  # diisi otomatis via generate_output_dir(), bukan input user

    def __post_init__(self):
        if not self.out_dir:
            self.out_dir = generate_output_dir(self.out_dir_base)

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

        if self.include_stand:
            if self.stand_lid_thickness_mm <= 0:
                errors.append("Tebal tutup kompartemen harus > 0")
            if self.stand_compartment_wall_mm <= 0:
                errors.append("Tebal dinding kompartemen harus > 0")
            if self.stand_pole_id_mm <= 0 or self.stand_pole_id_mm >= self.stand_pole_od_mm:
                errors.append("Diameter dalam tiang harus > 0 dan lebih kecil dari diameter luar")
            if self.stand_compartment_height_mm < 0:
                errors.append("Tinggi rongga baterai tidak boleh negatif")
            if self.stand_compartment_height_mm >= self.Z * 10.0:
                errors.append("Rongga baterai harus lebih pendek dari Z (sisa tiang harus > 0)")
            footprint_half_mm = None
            if self.shape == SHAPE_BOX and self.X > 0 and self.Y > 0:
                footprint_half_mm = min(self.X, self.Y) * 10.0 / 2.0
            elif self.shape == SHAPE_SILINDER and self.diameter > 0:
                footprint_half_mm = self.diameter * 10.0 / 2.0
            if footprint_half_mm is not None:
                if footprint_half_mm <= self.stand_pole_od_mm / 2.0:
                    errors.append("Footprint terlalu kecil untuk diameter luar tiang")
                if self.stand_compartment_height_mm > 0 and \
                        (footprint_half_mm - self.stand_compartment_wall_mm) <= self.stand_pole_od_mm / 2.0:
                    errors.append("Dinding kompartemen terlalu tebal untuk footprint ini")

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


def _catmull_rom_to_bezier(pts: np.ndarray) -> str:
    """Konversi polygon tertutup (hasil approxPolyDP) menjadi path SVG halus
    memakai kurva Catmull-Rom -> cubic Bezier, supaya tepi siluet melengkung
    tidak jadi patah-patah (konsisten dengan pipeline deteksi_cetak.html /
    silinder_cetak.html)."""
    n = len(pts)
    if n < 3:
        return ""
    d = f"M {pts[0][0]:.2f},{pts[0][1]:.2f} "
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n]
        c1 = p1 + (p2 - p0) / 6.0
        c2 = p2 - (p3 - p1) / 6.0
        d += f"C {c1[0]:.2f},{c1[1]:.2f} {c2[0]:.2f},{c2[1]:.2f} {p2[0]:.2f},{p2[1]:.2f} "
    d += "Z"
    return d


def contours_to_svg_path(contours, approx_epsilon_ratio=0.001, smooth: bool = True) -> str:
    if not contours:
        return ""
    segments = []
    for c in contours:
        if len(c) < 3:
            continue
        epsilon = approx_epsilon_ratio * cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, epsilon, True)
        pts = approx.reshape(-1, 2).astype(np.float64)
        if len(pts) < 3:
            continue
        if smooth and len(pts) >= 4:
            seg = _catmull_rom_to_bezier(pts)
        else:
            seg = f"M {pts[0][0]:.2f},{pts[0][1]:.2f} " + \
                  " ".join(f"L {p[0]:.2f},{p[1]:.2f}" for p in pts[1:]) + " Z"
        segments.append(seg)
    return " ".join(segments)


def format_num(num: float) -> str:
    return f"{num:g}"


# ============================================================================
# 4. GEOMETRI — BOX
# ============================================================================

def compute_mapping_box(side: str, config: ProjectConfig,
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

def compute_mapping_silinder(seg_idx: int, config: ProjectConfig,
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

def proses_sisi_box(side: str, config: ProjectConfig,
                    w_src: int, h_src: int, cx0: float, cy0: float,
                    scale_cm_per_px: float, panel_height_cm: float,
                    src_img: np.ndarray, thresh_val: float) -> Dict:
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

    _, panel_bin = cv2.threshold(panel_img, thresh_val, 255, cv2.THRESH_BINARY)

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

def proses_segmen_silinder(seg_idx: int, config: ProjectConfig,
                           w_src: int, h_src: int, cx0: float, cy0: float,
                           scale_cm_per_px: float, panel_height_cm: float,
                           src_img: np.ndarray, thresh_val: float) -> Dict:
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
    _, panel_bin = cv2.threshold(panel_img, thresh_val, 255, cv2.THRESH_BINARY)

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


def proses_alas_silinder(config: ProjectConfig,
                         w_src: int, h_src: int, cx0: float, cy0: float,
                         scale_cm_per_px: float, src_img: np.ndarray,
                         thresh_val: float) -> Dict:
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
    _, panel_bin = cv2.threshold(panel_img, thresh_val, 255, cv2.THRESH_BINARY)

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

def _draw_info_page(pdf: "FPDF", config: ProjectConfig):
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

# ============================================================
# STL Alas + Tiang Lampu (bentuk solid utuh, bukan per-panel)
# ============================================================
import struct as _struct


def _stand_polygon_boundary_ray(shape: str, half_x_mm: float, half_y_or_r_mm: float,
                                 thetas: "np.ndarray") -> "np.ndarray":
    """Titik tepi footprint (box/silinder) di sepanjang sudut `thetas`,
    hasil perpotongan sinar dari pusat dengan tepi bentuk."""
    pts = np.zeros((len(thetas), 2))
    if shape == SHAPE_BOX:
        cos_t, sin_t = np.cos(thetas), np.sin(thetas)
        with np.errstate(divide='ignore'):
            tx = np.where(np.abs(cos_t) > 1e-12, half_x_mm / np.abs(cos_t), np.inf)
            ty = np.where(np.abs(sin_t) > 1e-12, half_y_or_r_mm / np.abs(sin_t), np.inf)
        t = np.minimum(tx, ty)
        pts[:, 0] = t * cos_t
        pts[:, 1] = t * sin_t
    else:
        R = half_y_or_r_mm
        pts[:, 0] = R * np.cos(thetas)
        pts[:, 1] = R * np.sin(thetas)
    return pts


def _stand_ring3(pts2d: "np.ndarray", z: float) -> "np.ndarray":
    n = len(pts2d)
    out = np.zeros((n, 3))
    out[:, 0:2] = pts2d
    out[:, 2] = z
    return out


def _stand_add_annulus(tris: List[Tuple], outer_ring, inner_ring, facing_up: bool):
    n = len(outer_ring)
    for i in range(n):
        j = (i + 1) % n
        a, b = outer_ring[i], outer_ring[j]
        c, d = inner_ring[i], inner_ring[j]
        if facing_up:
            tris.append((a, b, d)); tris.append((a, d, c))
        else:
            tris.append((a, d, b)); tris.append((a, c, d))


def _stand_add_wall(tris: List[Tuple], lower_ring, upper_ring, outward: bool):
    n = len(lower_ring)
    for i in range(n):
        j = (i + 1) % n
        l0, l1 = lower_ring[i], lower_ring[j]
        u0, u1 = upper_ring[i], upper_ring[j]
        if outward:
            tris.append((l0, l1, u1)); tris.append((l0, u1, u0))
        else:
            tris.append((l0, u1, l1)); tris.append((l0, u0, u1))


def _stand_compute_heights(config: "ProjectConfig") -> Dict:
    """Hitung semua level tinggi (mm) yang dipakai bersama oleh mesh
    kompartemen/tiang DAN mesh panel (supaya keduanya selalu konsisten)."""
    comp_h = max(0.0, config.stand_compartment_height_mm)
    lid_t = config.stand_lid_thickness_mm
    Z_mm = config.Z * 10.0
    pole_h = Z_mm - comp_h
    eps = 0.02
    lid_z0 = comp_h - eps if comp_h > 0 else 0.0
    lid_z1 = lid_z0 + lid_t
    pole_z1 = lid_z1 + pole_h
    return {"comp_h": comp_h, "lid_z0": lid_z0, "lid_z1": lid_z1,
            "pole_h": pole_h, "pole_z1": pole_z1, "eps": eps}


def build_stand_mesh(config: "ProjectConfig", n_seg: int = 64) -> List[Tuple]:
    """Bangun mesh solid (list segitiga) untuk kompartemen baterai + tiang
    berlubang, mengikuti footprint box (X x Y) atau silinder (diameter).
    ALAS TIDAK DIBUAT DI SINI — dibuat sendiri oleh user; struktur ini
    dipasang berdiri DI ATAS alas tsb.

    Susunan dari bawah (2 solid terpisah, saling menempel/overlap tipis):
      1) Dinding kompartemen — hanya dinding (tebal stand_compartment_
         wall_mm), TERBUKA di bawah (seperti wadah, tempat baterai
         dimasukkan / duduk di atas alas) dan terbuka di atas (ditutup
         solid #2). Hanya ada jika stand_compartment_height_mm > 0.
      2) Tutup kompartemen (lid pejal setebal stand_lid_thickness_mm,
         berlubang kabel kecil di tengah) + tiang di atasnya, dipendekkan
         sebesar tinggi kompartemen (pole_h = Z - tinggi_rongga).
    """
    r_in = config.stand_pole_id_mm / 2.0
    r_out = config.stand_pole_od_mm / 2.0
    wall_mm = config.stand_compartment_wall_mm
    h = _stand_compute_heights(config)
    comp_h, lid_z0, lid_z1, pole_z1 = h["comp_h"], h["lid_z0"], h["lid_z1"], h["pole_z1"]

    if config.shape == SHAPE_BOX:
        half_x = (config.X * 10.0) / 2.0
        half_y = (config.Y * 10.0) / 2.0
    else:
        half_x = half_y = (config.diameter * 10.0) / 2.0

    thetas = np.linspace(0, 2 * math.pi, n_seg, endpoint=False)
    footprint2d = _stand_polygon_boundary_ray(config.shape, half_x, half_y, thetas)
    bore2d = np.stack([r_in * np.cos(thetas), r_in * np.sin(thetas)], axis=1)
    tube2d = np.stack([r_out * np.cos(thetas), r_out * np.sin(thetas)], axis=1)

    tris: List[Tuple] = []

    # --- Solid 1: dinding kompartemen -- terbuka penuh atas & bawah ---
    # (pipa/kotak berongga, seperti wadah; hanya ada jika comp_h > 0)
    if comp_h > 0:
        if config.shape == SHAPE_BOX:
            inner_half_x = half_x - wall_mm
            inner_half_y = half_y - wall_mm
        else:
            inner_half_x = inner_half_y = half_x - wall_mm
        inner2d = _stand_polygon_boundary_ray(config.shape, inner_half_x, inner_half_y, thetas)

        outer_z0 = _stand_ring3(footprint2d, 0.0)
        outer_z1 = _stand_ring3(footprint2d, comp_h)
        inner_z0 = _stand_ring3(inner2d, 0.0)
        inner_z1 = _stand_ring3(inner2d, comp_h)

        _stand_add_wall(tris, outer_z0, outer_z1, outward=True)   # dinding luar
        _stand_add_wall(tris, inner_z0, inner_z1, outward=False)  # dinding dalam
        # sengaja TIDAK ditutup di z=0 (bawah, tempat baterai masuk / duduk
        # di atas alas) maupun di z=comp_h (atas, ditutup solid #2) --
        # persis seperti pipa terbuka kedua ujungnya, valid untuk dicetak.

    # --- Solid 2: tutup kompartemen (lid pejal) + tiang ---
    # Lid dimulai sedikit (eps) di bawah comp_h supaya overlap ke dalam
    # dinding kompartemen (jika ada) -- union bersih tanpa celah.
    footprint_lidz0 = _stand_ring3(footprint2d, lid_z0)
    footprint_lidz1 = _stand_ring3(footprint2d, lid_z1)
    bore_lidz0 = _stand_ring3(bore2d, lid_z0)
    bore_lidz1 = _stand_ring3(bore2d, lid_z1)
    bore_polez1 = _stand_ring3(bore2d, pole_z1)
    tube_lidz1 = _stand_ring3(tube2d, lid_z1)
    tube_polez1 = _stand_ring3(tube2d, pole_z1)

    _stand_add_annulus(tris, footprint_lidz0, bore_lidz0, facing_up=False)  # dasar lid
    _stand_add_wall(tris, footprint_lidz0, footprint_lidz1, outward=True)   # dinding luar lid
    _stand_add_wall(tris, bore_lidz0, bore_lidz1, outward=False)           # lubang kabel lewat lid
    _stand_add_annulus(tris, footprint_lidz1, tube_lidz1, facing_up=True)  # atap lid / dudukan tiang
    _stand_add_wall(tris, tube_lidz1, tube_polez1, outward=True)          # dinding luar tiang
    _stand_add_wall(tris, bore_lidz1, bore_polez1, outward=False)         # lubang kabel lewat tiang
    _stand_add_annulus(tris, tube_polez1, bore_polez1, facing_up=True)    # bibir atas tiang

    return tris


def write_binary_stl(tris: List[Tuple], filepath: str, name: bytes = b"shadow_art_stand") -> None:
    """Tulis mesh segitiga (koordinat dalam mm) ke file STL biner."""
    with open(filepath, "wb") as f:
        header = name[:80].ljust(80, b"\x00")
        f.write(header)
        f.write(_struct.pack("<I", len(tris)))
        for a, b, c in tris:
            v1 = np.array(b) - np.array(a)
            v2 = np.array(c) - np.array(a)
            normal = np.cross(v1, v2)
            norm_len = np.linalg.norm(normal)
            if norm_len > 1e-12:
                normal = normal / norm_len
            else:
                normal = np.zeros(3)
            f.write(_struct.pack("<3f", *normal))
            for v in (a, b, c):
                f.write(_struct.pack("<3f", *v))
            f.write(_struct.pack("<H", 0))


# ============================================================
# Panel dengan pola siluet asli sebagai lubang tembus (khusus BOX dulu)
# ============================================================

def _add_quad_ref(tris: List[Tuple], p00, p01, p11, p10, ref_dir: "np.ndarray"):
    """Tambahkan 1 quad (2 segitiga) dengan winding yang otomatis
    dikoreksi supaya normalnya searah ref_dir (menghindari kesalahan
    tangan/arah tanpa perlu hitung manual per kasus)."""
    for a, b, c in ((p00, p01, p11), (p00, p11, p10)):
        n = np.cross(np.array(b) - np.array(a), np.array(c) - np.array(a))
        if np.dot(n, ref_dir) < 0:
            tris.append((tuple(a), tuple(c), tuple(b)))
        else:
            tris.append((tuple(a), tuple(b), tuple(c)))


def build_pixel_wall_mesh(mask: "np.ndarray", outer_fn, inner_fn) -> List[Tuple]:
    """Bangun mesh solid tipis (dinding + lubang pola) dari mask piksel 2D
    (True=material tetap ada, False=lubang/tercetak). outer_fn(row,col) dan
    inner_fn(row,col) memetakan koordinat grid (boleh pecahan) ke titik 3D
    (mm) di permukaan luar & dalam dinding. Teknik: per sel yang solid,
    buat 1 kotak kecil (voxel tipis) — union semua kotak menghasilkan
    dinding penuh dengan lubang pas di tempat pola gelap, watertight."""
    n_rows, n_cols = mask.shape
    tris: List[Tuple] = []

    def outer(r, c):
        return np.array(outer_fn(r, c), dtype=float)

    def inner(r, c):
        return np.array(inner_fn(r, c), dtype=float)

    for r in range(n_rows):
        for c in range(n_cols):
            if not mask[r, c]:
                continue
            o00, o01, o11, o10 = outer(r, c), outer(r, c + 1), outer(r + 1, c + 1), outer(r + 1, c)
            i00, i01, i11, i10 = inner(r, c), inner(r, c + 1), inner(r + 1, c + 1), inner(r + 1, c)

            center_outer = (o00 + o01 + o11 + o10) / 4.0
            center_inner = (i00 + i01 + i11 + i10) / 4.0
            ref_out = center_outer - center_inner  # arah "keluar" permukaan luar

            _add_quad_ref(tris, o00, o01, o11, o10, ref_out)    # permukaan luar
            _add_quad_ref(tris, i00, i01, i11, i10, -ref_out)   # permukaan dalam

            # dinding samping tiap sel — hanya jika tetangga itu BUKAN solid
            # (celah/lubang atau tepi grid), memakai titik tengah sel
            # tetangga (via outer_fn, boleh di luar grid) sebagai referensi arah keluar
            edges = (
                (-1, 0, o00, o01, i00, i01),
                (1, 0, o10, o11, i10, i11),
                (0, -1, o00, o10, i00, i10),
                (0, 1, o01, o11, i01, i11),
            )
            for dr, dc, oa, ob, ia, ib in edges:
                nr, nc = r + dr, c + dc
                if 0 <= nr < n_rows and 0 <= nc < n_cols and mask[nr, nc]:
                    continue
                neighbor_center = outer(nr + 0.5, nc + 0.5)
                cur_center = outer(r + 0.5, c + 0.5)
                ref_side = neighbor_center - cur_center
                _add_quad_ref(tris, oa, ob, ib, ia, ref_side)
    return tris


def _box_wall_uv_to_xyz(side: str, w_cm: float, h_cm: float,
                        X_mm: float, Y_mm: float,
                        panel_bottom_mm: float, offset_mm: float):
    """Return fungsi f(row,col) -> (x,y,z) mm untuk sisi box tertentu,
    pada jarak `offset_mm` dari permukaan luar (0=luar, +ke dalam).
    Orientasi kiri/kanan gambar disamakan dengan compute_mapping_box."""
    w_mm = w_cm * 10.0
    h_mm = h_cm * 10.0

    def f(row, col):
        u = col  # akan dibagi n_cols oleh caller (lihat wrapper di bawah)
        v = row
        return u, v

    if side == 'Kanan':
        def fn(row, col, n_rows, n_cols):
            u = col / n_cols
            v = row / n_rows
            y = w_mm / 2.0 - u * w_mm
            z = panel_bottom_mm + h_mm * (1.0 - v)
            x = X_mm / 2.0 - offset_mm
            return (x, y, z)
    elif side == 'Kiri':
        def fn(row, col, n_rows, n_cols):
            u = col / n_cols
            v = row / n_rows
            y = -w_mm / 2.0 + u * w_mm
            z = panel_bottom_mm + h_mm * (1.0 - v)
            x = -X_mm / 2.0 + offset_mm
            return (x, y, z)
    elif side == 'Atas':
        def fn(row, col, n_rows, n_cols):
            u = col / n_cols
            v = row / n_rows
            x = -w_mm / 2.0 + u * w_mm
            z = panel_bottom_mm + h_mm * (1.0 - v)
            y = Y_mm / 2.0 - offset_mm
            return (x, y, z)
    else:  # 'Bawah'
        def fn(row, col, n_rows, n_cols):
            u = col / n_cols
            v = row / n_rows
            x = w_mm / 2.0 - u * w_mm
            z = panel_bottom_mm + h_mm * (1.0 - v)
            y = -Y_mm / 2.0 + offset_mm
            return (x, y, z)
    return fn


def build_panel_walls_mesh_box(results: List[Dict], config: "ProjectConfig",
                               panel_bottom_mm: float) -> List[Tuple]:
    """Baca ulang PNG panel box (Kanan/Kiri/Atas/Bawah) yang SUDAH tersimpan
    (tidak mengubah file itu), lalu bangun dinding solid tipis dengan lubang
    persis di pola siluetnya (grid piksel yang diresample ke resolusi cetak
    3D), ditempatkan di posisi 3D yang benar mengelilingi tiang."""
    X_mm = config.X * 10.0
    Y_mm = config.Y * 10.0
    wall_mm = config.stand_panel_wall_mm
    res = config.stand_panel_resolution_px_cm
    tris: List[Tuple] = []

    for res_item in results:
        side = res_item.get("side")
        if side not in ('Kanan', 'Kiri', 'Atas', 'Bawah'):
            continue  # lewati 'Alas' (bukan dinding berdiri)
        png_path = res_item["png_path"]
        w_cm, h_cm = res_item["w_cm"], res_item["h_cm"]
        if not os.path.isfile(png_path) or w_cm <= 0 or h_cm <= 0:
            continue

        img = cv2.imread(png_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            continue

        n_cols = max(1, int(round(w_cm * res)))
        n_rows = max(1, int(round(h_cm * res)))
        small = cv2.resize(img, (n_cols, n_rows), interpolation=cv2.INTER_AREA)
        mask = small > 127  # True = putih = material tetap ada; hitam = lubang pola

        fn = _box_wall_uv_to_xyz(side, w_cm, h_cm, X_mm, Y_mm, panel_bottom_mm, 0.0)
        fn_inner = _box_wall_uv_to_xyz(side, w_cm, h_cm, X_mm, Y_mm, panel_bottom_mm, wall_mm)

        outer_fn = lambda r, c, _fn=fn: _fn(r, c, n_rows, n_cols)
        inner_fn = lambda r, c, _fn=fn_inner: _fn(r, c, n_rows, n_cols)

        wall_tris = build_pixel_wall_mesh(mask, outer_fn, inner_fn)
        tris.extend(wall_tris)
        log.info(f"    - Panel {side}: {len(wall_tris)} segitiga ({n_cols}x{n_rows} sel)")

    return tris


def build_stand_stl(config: "ProjectConfig", results: Optional[List[Dict]] = None) -> Optional[str]:
    """Buat file STL kompartemen+tiang(+panel jika box) di config.out_dir.
    Return path, atau None jika gagal."""
    try:
        tris = build_stand_mesh(config)

        if config.stand_include_panels and config.shape == SHAPE_BOX and results:
            h = _stand_compute_heights(config)
            panel_bottom_mm = h["lid_z1"]
            log.info("[*] Menyisipkan pola panel ke STL (box)...")
            panel_tris = build_panel_walls_mesh_box(results, config, panel_bottom_mm)
            tris.extend(panel_tris)
        elif config.stand_include_panels and config.shape == SHAPE_SILINDER:
            log.info("[!] Panel-di-STL untuk bentuk silinder belum didukung — "
                     "STL hanya berisi kompartemen+tiang.")

        stl_path = os.path.join(config.out_dir, "alas_tiang_lampu.stl")
        write_binary_stl(tris, stl_path)
        return stl_path
    except Exception as e:
        log.warning(f"[!] Gagal membuat STL kompartemen+tiang: {e}")
        return None


def build_pdf(results: List[Dict], out_dir: str, config: ProjectConfig) -> Optional[str]:
    shape = config.shape
    log.info("[*] Merangkai PDF A4 (Skala 1:1)...")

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
    log.info(f"  [+] PDF siap cetak: {pdf_path}")
    return pdf_path

# ============================================================================
# 10. RICH HELPERS & PRINT
# ============================================================================

def print_config_summary(config: ProjectConfig, panel_height_cm: float, items: List[str]):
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
        log.info(f"[*] Shape: {config.shape.upper()} | Output: {config.out_dir}")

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
        log.info("\n-- Hasil Render --")
        for r in results:
            ukuran = f"{format_num(r['w_cm'])} x {format_num(r['h_cm'])}"
            log.info(f"  [OK] {r['side']:10s} | {ukuran:>13s} cm | {os.path.basename(r['png_path'])}")


# ============================================================================
# 11. MESIN UTAMA
# ============================================================================

class RenderError(Exception):
    """Error domain-level saat proses render gagal (bukan bug internal)."""
    pass


def _run_thread_pool(task_specs: List[Tuple[str, callable, tuple]]) -> List[Dict]:
    """Jalankan beberapa task paralel dan tangani error dengan aman:
    begitu satu task gagal, task lain yang belum jalan dibatalkan, dan
    error diteruskan dengan pesan yang jelas (bukan traceback mentah)."""
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(task_specs))) as executor:
        futures = {
            executor.submit(fn, *args): label for label, fn, args in task_specs
        }
        try:
            for future in concurrent.futures.as_completed(futures):
                label = futures[future]
                try:
                    res = future.result()
                except Exception as exc:
                    # Batalkan task lain yang belum mulai untuk menghindari kerja sia-sia
                    for f in futures:
                        f.cancel()
                    raise RenderError(f"Gagal render '{label}': {exc}") from exc
                results.append(res)
                log.info(f"  [OK] {label} selesai")
        except RenderError:
            raise
    return results


def run_engine(config: ProjectConfig) -> bool:
    errors = config.validate()
    if errors:
        for e in errors:
            log.error(f"[ERROR] {e}")
        return False

    src_img = cv2.imread(config.image_path, cv2.IMREAD_GRAYSCALE)
    if src_img is None:
        log.error(f"[ERROR] Gagal membaca gambar: {config.image_path}")
        return False

    h_src, w_src = src_img.shape
    cx0, cy0 = w_src / 2.0, h_src / 2.0
    scale_cm_per_px = config.source_size_cm / w_src

    # Threshold Otsu dihitung SEKALI dari keseluruhan gambar sumber, lalu
    # dipakai konsisten di semua panel. Kalau tiap panel di-threshold
    # sendiri-sendiri, level hitam-putih antar panel bisa beda dan garis
    # sambungan jadi tidak rapi.
    global_thresh, _ = cv2.threshold(src_img, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    log.info(f"[*] Threshold global (Otsu): {global_thresh:.1f}")

    try:
        if config.shape == SHAPE_BOX:
            tertinggi = hitung_tinggi_panel_box(config.Z, config.X, config.Y, config.rasio_radius)
            panel_height_cm = math.ceil(tertinggi)

            sides = ['Atas', 'Bawah', 'Kanan', 'Kiri']
            if config.include_alas:
                sides.append('Alas')

            print_config_summary(config, panel_height_cm, sides)
            log.info("[*] Render BOX (multi-threading)...")

            task_specs = [
                (f"Sisi {side}", proses_sisi_box,
                 (side, config, w_src, h_src, cx0, cy0, scale_cm_per_px,
                  panel_height_cm, src_img, global_thresh))
                for side in sides
            ]
            results = _run_thread_pool(task_specs)
            results.sort(key=lambda r: sides.index(r["side"]) if r["side"] in sides else 99)

        elif config.shape == SHAPE_SILINDER:
            tertinggi = hitung_tinggi_panel_silinder(config.Z, config.diameter, config.rasio_radius)
            panel_height_cm = math.ceil(tertinggi)

            items = [f"Seg {i+1}" for i in range(config.num_segments)]
            if config.include_alas:
                items.append("Alas Lingkaran")

            print_config_summary(config, panel_height_cm, items)
            log.info("[*] Render SILINDER (multi-threading)...")

            task_specs = [
                (f"Segmen {i + 1}/{config.num_segments}", proses_segmen_silinder,
                 (i, config, w_src, h_src, cx0, cy0, scale_cm_per_px,
                  panel_height_cm, src_img, global_thresh))
                for i in range(config.num_segments)
            ]
            if config.include_alas:
                task_specs.append((
                    "Alas lingkaran", proses_alas_silinder,
                    (config, w_src, h_src, cx0, cy0, scale_cm_per_px, src_img, global_thresh)
                ))

            results = _run_thread_pool(task_specs)
            results.sort(key=lambda r: int(r["side"].split()[-1]) if r["side"].startswith("Seg") else 999)
        else:
            log.error(f"[ERROR] Shape tidak dikenal: {config.shape}")
            return False

    except RenderError as exc:
        log.error(f"[ERROR] {exc}")
        log.error(f"    File parsial (jika ada) tersimpan di: {config.out_dir}")
        return False

    print_results_summary(results)
    build_pdf(results, config.out_dir, config)

    if config.include_stand:
        stl_path = build_stand_stl(config, results)
        if stl_path:
            log.info(f"[*] STL alas+tiang lampu: {stl_path}")

    log.info(f"\nSelesai! Cek folder: {config.out_dir}")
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

def run_interactive_menu() -> Optional[ProjectConfig]:
    if not HAS_QUESTIONARY:
        log.info("[INFO] 'questionary' tidak terinstall. Gunakan mode CLI (--help).")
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

    include_stand = questionary.confirm(
        "Sertakan STL kompartemen+tiang lampu (tiang berlubang OD 8mm/ID 4mm, tembus untuk kabel)? "
        "Alas TIDAK termasuk (dibuat sendiri).",
        default=True,
    ).ask()
    lid_thickness = 3.0
    wall_thickness = 2.0
    compartment_height_mm = 20.0
    if include_stand:
        lid_thickness = float(questionary.text(
            "Ketebalan tutup kompartemen [mm]:", default="3.0", validate=FV(0.5, 50)
        ).ask() or 3.0)
        compartment_cm = float(questionary.text(
            "Tinggi rongga baterai [cm] (0 = tanpa kompartemen):", default="2.0", validate=FV(0, Z - 0.1)
        ).ask() or 2.0)
        compartment_height_mm = compartment_cm * 10.0
        if compartment_height_mm > 0:
            wall_thickness = float(questionary.text(
                "Ketebalan dinding kompartemen [mm]:", default="2.0", validate=FV(0.5, 20)
            ).ask() or 2.0)

    # Folder output SENGAJA tidak ditanyakan ke user — dibuat otomatis dengan
    # nama unik (timestamp + random) di generate_output_dir(), supaya tidak
    # ada risiko path aneh/tabrakan/menimpa hasil render sebelumnya.
    return ProjectConfig(
        image_path=image_path, Z=Z, X=X, Y=Y, rasio_radius=rasio,
        res_px_per_cm=res, thickness_mm=thickness, include_alas=include_alas,
        source_size_cm=source_size, shape=shape,
        diameter=diameter, num_segments=num_segments, overlap_mm=overlap_mm,
        include_stand=include_stand, stand_lid_thickness_mm=lid_thickness,
        stand_compartment_wall_mm=wall_thickness,
        stand_compartment_height_mm=compartment_height_mm,
    )


def parse_cli_args() -> Tuple[ProjectConfig, argparse.Namespace]:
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
    parser.add_argument("--no-stand", action="store_true",
                         help="Jangan buat STL kompartemen+tiang lampu (alas TIDAK termasuk)")
    parser.add_argument("--stand-lid-thickness", type=float, default=3.0,
                         help="Ketebalan tutup kompartemen (mm)")
    parser.add_argument("--stand-compartment-cm", type=float, default=2.0,
                         help="Tinggi rongga baterai (cm); 0 = tanpa kompartemen")
    parser.add_argument("--stand-wall-thickness", type=float, default=2.0,
                         help="Ketebalan dinding kompartemen (mm)")
    parser.add_argument("--stand-od", type=float, default=8.0,
                         help="Diameter luar tiang lampu (mm)")
    parser.add_argument("--stand-id", type=float, default=4.0,
                         help="Diameter dalam/lubang kabel tiang lampu (mm)")
    parser.add_argument(
        "--out-base", default="hasil_render",
        help="Folder INDUK tempat folder hasil render (nama folder render selalu dibuat otomatis & unik)",
    )
    parser.add_argument("--cli", action="store_true")
    parser.add_argument("--yes", "-y", action="store_true",
                         help="Install semua dependency tanpa prompt (mode non-interaktif)")
    parser.add_argument("--verbose", "-v", action="store_true")
    args = parser.parse_args()

    # out_dir SENGAJA tidak diisi dari args.out_base langsung — hanya dipakai
    # sebagai folder induk. Nama folder render itu sendiri selalu dibuat oleh
    # generate_output_dir() lewat ProjectConfig.__post_init__, tidak pernah
    # berasal dari string bebas yang diketik pengguna.
    config = ProjectConfig(
        image_path=args.image, Z=args.Z, X=args.X, Y=args.Y,
        rasio_radius=args.rasio_radius, res_px_per_cm=args.res,
        thickness_mm=args.thickness, include_alas=args.alas,
        source_size_cm=args.source_size, out_dir_base=args.out_base,
        shape=args.shape, diameter=args.diameter,
        num_segments=args.segmen, overlap_mm=args.overlap,
        include_stand=not args.no_stand, stand_lid_thickness_mm=args.stand_lid_thickness,
        stand_compartment_wall_mm=args.stand_wall_thickness,
        stand_compartment_height_mm=args.stand_compartment_cm * 10.0,
        stand_pole_od_mm=args.stand_od, stand_pole_id_mm=args.stand_id,
    )
    return config, args


def main() -> None:
    auto_yes = "--yes" in sys.argv or "-y" in sys.argv
    verbose = "--verbose" in sys.argv or "-v" in sys.argv
    setup_logging(verbose=verbose)

    if not check_and_install_dependencies(auto_yes=auto_yes):
        log.error("\n[ERROR] Dependency wajib tidak terpenuhi.")
        sys.exit(1)

    # Import ulang modul opsional setelah kemungkinan baru diinstall di atas,
    # supaya tidak perlu restart proses untuk memakainya di run pertama.
    global HAS_QUESTIONARY, HAS_RICH, questionary, Validator, ValidationError
    global console, Console, Panel, Table
    if not HAS_QUESTIONARY and _check_module("questionary"):
        import questionary  # noqa: F811
        from questionary import Validator, ValidationError  # noqa: F811
        HAS_QUESTIONARY = True
    if not HAS_RICH and _check_module("rich"):
        from rich.console import Console  # noqa: F811
        from rich.panel import Panel  # noqa: F811
        from rich.table import Table  # noqa: F811
        HAS_RICH = True
        console = Console()

    force_cli = "--cli" in sys.argv or "--image" in sys.argv
    try:
        if force_cli:
            config, _ = parse_cli_args()
        else:
            config = run_interactive_menu()
            if config is None:
                return

        success = run_engine(config)
        sys.exit(0 if success else 1)

    except KeyboardInterrupt:
        log.error("\n[DIBATALKAN] Dihentikan oleh pengguna.")
        sys.exit(130)
    except RenderError as exc:
        log.error(f"\n[ERROR] {exc}")
        sys.exit(1)
    except Exception as exc:
        # Jaring pengaman terakhir: jangan tampilkan traceback mentah ke
        # pengguna awam, tapi tetap catat detail lengkap untuk debugging.
        log.error(f"\n[ERROR TAK TERDUGA] {exc}")
        log.debug(traceback.format_exc())
        sys.exit(1)


if __name__ == "__main__":
    main()
