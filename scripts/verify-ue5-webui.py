#!/usr/bin/env python3
"""
Lokal Linux Pre-Flight för UE 5.8 WebUI (CEF / Chromium).

Körs automatiskt i Linux-VM:en med /usr/bin/google-chrome + Python Playwright
för att verifiera:
  1. 0 console.error och 0 pageerror vid start med ?ue5=1&hidden=1.
  2. 100 % transparent bakgrund (rgba(0, 0, 0, 0)) på html, body, #root och .game3d.ue5-webui.
  3. Initialt dold (#root display: none) när ?hidden=1 används, och synlig efter __stlsUe5SetVisible(true).
  4. Faktisk PNG-pixelkontroll (alpha === 0 i mittpunkten av 1280x720) så UE5-scenen aldrig täcks av en mörk bakgrund.
  5. Live 120 Hz V8-brygga: __stlsUe5StartDrive, 10x __stlsUe5StepFrame och __stlsUe5StepForklift
     levererar giltig protokoll-JSON till window.ue.stlsbridge.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import struct
import sys
import threading
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
WEBUI_DIR = REPO_ROOT / "dist-core" / "stls-webui"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def start_static_server(directory: Path) -> tuple[http.server.ThreadingHTTPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def decode_png_rgba_pixel(png_bytes: bytes, x: int, y: int) -> tuple[int, int, int, int]:
    """Ren Python-avkodare för 8-bitars RGBA/RGB PNG utan externa bibliotek (Pillow behövs ej)."""
    if png_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Ogiltig PNG-signatur")

    pos = 8
    width = height = bit_depth = color_type = 0
    idat_chunks: list[bytes] = []

    while pos < len(png_bytes):
        length = struct.unpack(">I", png_bytes[pos : pos + 4])[0]
        ctype = png_bytes[pos + 4 : pos + 8]
        data = png_bytes[pos + 8 : pos + 8 + length]
        pos += 12 + length

        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", data)
            if bit_depth != 8 or interlace != 0 or color_type not in (2, 6):
                raise ValueError(f"Oväntat PNG-format: bit_depth={bit_depth}, color_type={color_type}, interlace={interlace}")
        elif ctype == b"IDAT":
            idat_chunks.append(data)
        elif ctype == b"IEND":
            break

    if not (0 <= x < width and 0 <= y < height):
        raise ValueError(f"Pixel ({x}, {y}) utanför bild {width}x{height}")

    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_chunks))

    recon = bytearray(height * stride)
    src = 0
    for row in range(height):
        flt = raw[src]
        src += 1
        row_start = row * stride
        prev_start = (row - 1) * stride

        for i in range(stride):
            val = raw[src + i]
            a = recon[row_start + i - bpp] if i >= bpp else 0
            b = recon[prev_start + i] if row > 0 else 0
            c = recon[prev_start + i - bpp] if (row > 0 and i >= bpp) else 0

            if flt == 0:
                out = val
            elif flt == 1:
                out = (val + a) & 0xFF
            elif flt == 2:
                out = (val + b) & 0xFF
            elif flt == 3:
                out = (val + ((a + b) >> 1)) & 0xFF
            elif flt == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                out = (val + pr) & 0xFF
            else:
                raise ValueError(f"Okänt PNG-filter: {flt}")
            recon[row_start + i] = out
        src += stride

    off = y * stride + x * bpp
    if bpp == 4:
        return recon[off], recon[off + 1], recon[off + 2], recon[off + 3]
    return recon[off], recon[off + 1], recon[off + 2], 255


def main() -> int:
    index_html = WEBUI_DIR / "index.html"
    if not index_html.is_file():
        print(f"FEL: {index_html} saknas. Kör `npm run export:ue5` först.", file=sys.stderr)
        return 1

    server, port = start_static_server(WEBUI_DIR)
    url = f"http://127.0.0.1:{port}/index.html?ue5=1&hidden=1"
    console_errors: list[str] = []
    page_errors: list[str] = []

    chrome_path = "/usr/bin/google-chrome"
    launch_kwargs: dict[str, object] = {
        "headless": True,
        "args": [
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--headless=new",
        ],
    }
    if os.path.isfile(chrome_path):
        launch_kwargs["executable_path"] = chrome_path

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_kwargs)
            context = browser.new_context(viewport={"width": 1280, "height": 720})
            page = context.new_page()

            # Mocka UE5 SWebBrowser::BindUObject("stlsbridge", ...) FÖRE sidladdning
            page.add_init_script(
                """
                window.__mockUeCalls = { dock: [], drive: [], startDrive: [] };
                window.ue = {
                  stlsbridge: {
                    pushdocksnapshotjson(json) { window.__mockUeCalls.dock.push(json); },
                    pushdriveframejson(json) { window.__mockUeCalls.drive.push(json); },
                    requeststartdrive(routeMode, routeId) { window.__mockUeCalls.startDrive.push({ routeMode, routeId }); }
                  }
                };
                """
            )

            page.on(
                "console",
                lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            page.goto(url, wait_until="networkidle", timeout=30000)
            page.wait_for_function("() => typeof window.__stlsUe5StepFrame === 'function'", timeout=15000)

            # 1. Verifiera dolt startläge (?ue5=1&hidden=1) och transparent CSS
            hidden_state = page.evaluate(
                """() => {
                  const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
                  const bodyBg = getComputedStyle(document.body).backgroundColor;
                  const root = document.getElementById('root');
                  const rootStyle = root ? getComputedStyle(root) : null;
                  const g3d = document.querySelector('.game3d');
                  return {
                    htmlBg,
                    bodyBg,
                    rootBg: rootStyle ? rootStyle.backgroundColor : null,
                    rootDisplay: rootStyle ? rootStyle.display : null,
                    hasUe5Class: g3d ? g3d.classList.contains('ue5-webui') : false,
                    dockCalls: window.__mockUeCalls.dock.length,
                    lastDock: window.__mockUeCalls.dock[window.__mockUeCalls.dock.length - 1] || null,
                  };
                }"""
            )

            assert hidden_state["htmlBg"] == "rgba(0, 0, 0, 0)", f"html ej transparent: {hidden_state['htmlBg']}"
            assert hidden_state["bodyBg"] == "rgba(0, 0, 0, 0)", f"body ej transparent: {hidden_state['bodyBg']}"
            assert hidden_state["rootBg"] == "rgba(0, 0, 0, 0)", f"#root ej transparent: {hidden_state['rootBg']}"
            assert hidden_state["rootDisplay"] == "none", f"#root ej dold vid ?hidden=1: {hidden_state['rootDisplay']}"
            assert hidden_state["hasUe5Class"], "Saknar .game3d.ue5-webui klass"
            assert hidden_state["dockCalls"] >= 1 and hidden_state["lastDock"], "Ingen initial dock-snapshot skickades"

            initial_dock = json.loads(hidden_state["lastDock"])
            assert initial_dock["protocolVersion"] == 1, f"Fel protocolVersion: {initial_dock.get('protocolVersion')}"
            assert len(initial_dock.get("axles", [])) >= 2, "Färre än 2 axlar i initial dock-snapshot"

            # 2. Visa planerings-UI (Tab) och verifiera att mittytan är 100 % genomskinlig (alpha == 0)
            page.evaluate("() => window.__stlsUe5SetVisible(true)")
            page.wait_for_timeout(150)

            visible_state = page.evaluate(
                """() => {
                  const root = document.getElementById('root');
                  const g3d = document.querySelector('.game3d.ue5-webui');
                  return {
                    rootDisplay: root ? getComputedStyle(root).display : null,
                    rootBg: root ? getComputedStyle(root).backgroundColor : null,
                    g3dBg: g3d ? getComputedStyle(g3d).backgroundColor : null,
                  };
                }"""
            )
            assert visible_state["rootDisplay"] != "none", "#root förblev dold efter __stlsUe5SetVisible(true)"
            assert visible_state["rootBg"] == "rgba(0, 0, 0, 0)", f"#root ej transparent när synlig: {visible_state['rootBg']}"
            assert visible_state["g3dBg"] == "rgba(0, 0, 0, 0)", f".game3d.ue5-webui ej transparent: {visible_state['g3dBg']}"

            png_visible = page.screenshot(omit_background=True)
            center_rgba = decode_png_rgba_pixel(png_visible, 640, 360)
            assert center_rgba[3] == 0, f"Mittpixeln (640,360) i UE5-overlay är INTE transparent! RGBA={center_rgba}"

            # 3. Stäng tillbaka (Tab) och verifiera att hela rutan är 100 % transparent
            page.evaluate("() => window.__stlsUe5SetVisible(false)")
            page.wait_for_timeout(100)
            png_hidden = page.screenshot(omit_background=True)
            top_rgba = decode_png_rgba_pixel(png_hidden, 640, 24)
            assert top_rgba[3] == 0, f"Toppixeln (640,24) borde vara transparent i dolt läge! RGBA={top_rgba}"

            # 4. Kör 120 Hz V8-brygga: StartDrive(e4_hct) + 10x StepFrame + StepForklift
            bridge_result = page.evaluate(
                """() => {
                  window.__stlsUe5StartDrive(JSON.stringify({ routeMode: true, routeId: 'e4_hct', initialSpeed_ms: 0 }));
                  let lastDrive = '';
                  for (let i = 0; i < 10; i++) {
                    lastDrive = window.__stlsUe5StepFrame(JSON.stringify({
                      dt_s: 1 / 60,
                      throttle: 0.85,
                      brake: 0,
                      steer: 0.04,
                      reverse: false,
                      retarderStep: 0,
                      diffLock: false,
                      bogiePress: false,
                      escEnabled: true,
                    }));
                  }
                  const forkDock = window.__stlsUe5StepForklift(JSON.stringify({
                    dt_s: 0.05,
                    drive: 0.8,
                    steer: 0.2,
                    lift: 1.0,
                    brake: false,
                    carriedMass_kg: 0,
                    groundY_m: 0,
                  }));
                  return {
                    driveCalls: window.__mockUeCalls.drive.length,
                    lastDrive: JSON.parse(lastDrive),
                    forkDock: JSON.parse(forkDock),
                  };
                }"""
            )

            assert bridge_result["driveCalls"] >= 11, f"För få drive-callbacks: {bridge_result['driveCalls']}"
            last_drive = bridge_result["lastDrive"]
            assert last_drive["route"]["active"] is True, "Rutt ej aktiv efter StartDrive(e4_hct)"
            assert last_drive["route"]["routeId"] == "e4_hct", f"Fel routeId: {last_drive['route']['routeId']}"
            assert last_drive["speed_kmh"] > 0.1, f"Lastbilen rörde sig inte vid gaspådrag: {last_drive['speed_kmh']}"
            assert last_drive["audio"]["rpm"] > 600, f"Oväntat motorvarvtal: {last_drive['audio']['rpm']}"

            fork_h = bridge_result["forkDock"]["forklift"]["forkHeight_m"]
            assert fork_h > 0.05, f"Gaffeltruckens gaffel lyfte inte: {fork_h}"

            browser.close()

        if console_errors or page_errors:
            print("FEL: Konsol-/sidfel i UE5 WebUI:", file=sys.stderr)
            for err in console_errors + page_errors:
                print(f"  - {err}", file=sys.stderr)
            return 1

        print(
            f"OK: UE5 CEF WebUI Pre-Flight godkänd! "
            f"(mittpixel RGBA={center_rgba}, "
            f"E4-fart efter 10 steg={last_drive['speed_kmh']:.2f} km/h, "
            f"RPM={last_drive['audio']['rpm']:.0f}, "
            f"gaffelhöjd={fork_h:.3f} m, 0 fel)"
        )
        return 0
    finally:
        server.shutdown()


if __name__ == "__main__":
    sys.exit(main())
