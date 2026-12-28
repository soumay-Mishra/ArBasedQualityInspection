"""Browser end-to-end run of the Twyn-View flow with a fake camera (plan.md Phase 13).

Usage: python tests/e2e/session_e2e.py <dir containing clip.mjpeg> [base_url]
Screenshots s1..s10 are written to the same dir. Backend :8000 and vite (https) must be running.
"""
import sys, time, re, math
from playwright.sync_api import sync_playwright
D = sys.argv[1]
BASE = sys.argv[2] if len(sys.argv) > 2 else "https://127.0.0.1:3000"
log = lambda *a: print(*a, flush=True)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
                                f"--use-file-for-fake-video-capture={D}/clip.mjpeg", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 1280, "height": 800}, ignore_https_errors=True, permissions=["camera"])
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    page.goto(f"{BASE}/#/", wait_until="domcontentloaded", timeout=180000)
    page.get_by_text("Start Session").first.wait_for(timeout=30000); time.sleep(2)
    page.screenshot(path=f"{D}/s1_home.png")
    page.locator("tr", has_text="Elastic Rail Clip").first.click(); time.sleep(0.5)   # the clip video shows the ERC
    page.locator("aside button", has_text="Start Session").click()
    page.locator("input").nth(2).fill("E2E Inspector")
    page.get_by_role("button", name="Start", exact=True).click()
    t0 = time.time()
    pn0 = page.evaluate("performance.now()")
    pill = page.get_by_test_id("status-pill")
    pill.wait_for(timeout=60000)
    page.wait_for_function("() => !document.body.innerText.includes('Loading Progress')", timeout=120000)
    log("loaded in %.1fs" % (time.time() - t0)); time.sleep(1.5)
    page.screenshot(path=f"{D}/s2_guide.png")
    locked = None
    while time.time() - t0 < 120:
        if "Alignment Verified" in pill.inner_text():
            locked = time.time() - t0; break
        time.sleep(0.5)
    log("LOCKED after %.1fs" % locked if locked else "NOT LOCKED", "|", pill.inner_text().replace("\n", " "))
    tl = page.evaluate("() => window.__trackLog || []")
    tra = [x for x in tl if x["state"] == "TRACKING_GOOD"]
    mk = page.evaluate("() => window.__marks || {}")
    log("MARKS (s after open):", {k: round((v - pn0) / 1000, 2) for k, v in mk.items()})
    if tl and tra: log("APP TIMELINE: first frame result %.1fs, locked %.1fs after opening the session" % ((tl[0]["t"] - pn0) / 1000, (tra[0]["t"] - pn0) / 1000))
    pre = [x for x in tl if x["state"] == "NOT_TRACKED"]
    log("acq log (state, inl, rmsMm, region, silIoU, bank, init, ms):", [(x["state"][:3], round(x["inl"], 2), round(x.get("rmsMm") or 0, 2),
        round(x.get("region") or 0, 2), round(x["sil"], 2) if x.get("sil") is not None else None, x.get("bank"), x.get("init"), int(x["ms"])) for x in pre[-12:]])
    log("frames before lock: %d, avg %.0f ms/frame, inlier ratio while searching: max %.2f, median %.2f" % (
        len(pre), sum(x["ms"] for x in tl) / max(1, len(tl)),
        max([x["inl"] for x in pre] or [0]), sorted([x["inl"] for x in pre] or [0])[len(pre) // 2] if pre else 0))
    log("timeline (t ms since first, ms, state):", [(int(x["t"] - tl[0]["t"]), int(x["ms"]), x["state"][:3], x.get("init")) for x in tl[:20]])
    log("first 30 (inl, rms, cov):", [(round(x["inl"], 2), round(x["rms"], 1), round(x["cov"], 2)) for x in tl[:30]])
    time.sleep(2); page.screenshot(path=f"{D}/s3_locked.png")
    # stays locked while the clip moves
    states = []
    for _ in range(10):
        states.append(pill.inner_text().split("\n")[0]); time.sleep(0.6)
    log("states while moving:", states)
    cal_txt = page.evaluate("() => document.body.innerText.split(String.fromCharCode(10)).find((l) => /Auto-calibrat|FOV prior kept|K ✓/.test(l)) || '?'")
    log("auto-calibration:", cal_txt)
    # inspection modes (spec 8.9): angle lock, freeze, resume
    sub = page.get_by_test_id("tracking-substate")
    modes = [sub.inner_text()]
    for name in ("Lock angle", "Lock angle", "Freeze overlay", "Freeze overlay"):
        page.get_by_role("button", name=name).click(); time.sleep(0.8)
        modes.append(sub.inner_text())
    log("modes (free, lock, resume, freeze, resume):", modes)
    page.get_by_role("button", name="Tools").click()
    page.get_by_role("menuitem", name="Assisted Deviation Detection").click(); time.sleep(2)
    page.screenshot(path=f"{D}/s4_deviation.png")
    # Clipping Tool (reference video 2:54-4:00): vertical / horizontal / 3D plane, flip, chip "Clipping Active", close
    page.get_by_role("button", name="Tools").click()
    page.get_by_role("menuitem", name="Clipping Tool").click(); time.sleep(0.8)
    clip_modes = []
    for m in ["Vertical", "Horizontal", "3D plane"]:
        page.get_by_role("button", name=m, exact=True).click(); time.sleep(0.5)
        clip_modes.append(page.get_by_text(re.compile(r"Clipping - ")).first.inner_text())
    page.get_by_role("button", name="Vertical", exact=True).click(); time.sleep(0.3)
    page.get_by_role("button", name="\u21cb Flip").click(); time.sleep(0.3)
    chip = "Clipping Active" in page.locator("body").inner_text()
    page.screenshot(path=f"{D}/s4b_clipping.png")
    page.get_by_role("button", name="close clipping").click(); time.sleep(0.5)
    chip_after = "Clipping Active" in page.locator("body").inner_text()
    log("clipping modes:", clip_modes, "| chip while on:", chip, "| chip after close:", chip_after)
    # dimensional measurement of step 1 (wait for a locked frame)
    for _ in range(40):
        if "Alignment Verified" in pill.inner_text(): break
        time.sleep(0.25)
    page.locator("[data-testid=step-bar] button", has_text="Measure step").click()
    tm = time.time()
    msg = None
    for _ in range(360):
        txt = page.evaluate("() => document.body.innerText")
        m = re.search(r"(Measured [^\n]*|Lock the twin[^\n]*|Measurement failed[^\n]*)", txt)
        if m: msg = m.group(1); break
        time.sleep(0.5)
    log("measure: %s after %.1fs" % (msg, time.time() - tm))
    if msg and not msg.startswith("Measured 0/"):
        page.wait_for_function("() => document.body.innerText.includes('D-01 Overall length')", timeout=20000)
    time.sleep(1); page.screenshot(path=f"{D}/s5_measured.png")
    # Measurement Tool, real-edge mode: tap just inside the heel's outermost point
    import json as _json, pathlib as _pl
    _tm = _json.loads((_pl.Path(__file__).resolve().parents[2] / "backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json").read_text())
    heel = max(_tm["vertices"], key=lambda v: v[0])
    page.get_by_role("button", name="Tools").click()
    page.get_by_role("menuitem", name="Measurement Tool").click()
    page.get_by_role("button", name="Twin → Real edge").click()
    edge = None
    for attempt in range(3):
        for _ in range(40):
            if "Alignment Verified" in pill.inner_text(): break
            time.sleep(0.25)
        a = page.evaluate("p => window.__projectTwin(p)", heel)
        c = page.evaluate("p => window.__projectTwin(p)", [54.6, 34.0, -7.0])
        L = math.hypot(c["x"] - a["x"], c["y"] - a["y"]) or 1
        page.mouse.click(a["x"] + (c["x"] - a["x"]) / L * 6, a["y"] + (c["y"] - a["y"]) / L * 6)
        page.wait_for_function("() => !document.querySelector('[data-testid=edge-deviation]').innerText.includes('Measuring')", timeout=120000)
        edge = page.get_by_test_id("edge-deviation").inner_text()
        if "mm" in edge: break
    log("edge deviation at heel:", edge)
    page.screenshot(path=f"{D}/s5b_edge.png")
    page.get_by_role("button", name="close measure").click(); time.sleep(0.5)
    # manual inspection point anchored on the twin + observation capture
    page.get_by_role("button", name="Inspection point").click(); time.sleep(0.5)
    page.get_by_role("button", name="Create without anchor").click()
    page.get_by_role("dialog", name="Inspection point").wait_for()
    page.get_by_role("button", name="NOK").click()
    page.get_by_placeholder("Not set").first.fill("Heel")
    page.get_by_role("button", name="add capture").click()
    page.get_by_text("Observation Capture").wait_for(timeout=30000)
    cv = page.locator("canvas.cursor-crosshair"); bb = cv.bounding_box()
    page.mouse.move(bb["x"] + bb["width"] * .45, bb["y"] + bb["height"] * .4); page.mouse.down()
    for k in range(24):
        a = k / 23 * 2 * math.pi
        page.mouse.move(bb["x"] + bb["width"] * (.5 + .08 * math.cos(a)), bb["y"] + bb["height"] * (.45 + .1 * math.sin(a)))
    page.mouse.up(); time.sleep(0.5)
    page.screenshot(path=f"{D}/s6_sketch.png")
    page.get_by_role("button", name="Save capture").click(); page.get_by_text("Observation Capture").wait_for(state="detached", timeout=30000); time.sleep(1)
    page.get_by_role("dialog", name="Inspection point").get_by_role("button", name="Save").click(); time.sleep(2)
    page.screenshot(path=f"{D}/s7_point.png")
    # Leave inspection -> report
    page.get_by_role("button", name="Home").click()
    page.get_by_text("Leave Inspection").wait_for()
    page.screenshot(path=f"{D}/s8_leave.png")
    page.get_by_role("button", name="Leave", exact=True).click()
    page.get_by_test_id("page-indicator").wait_for(timeout=60000)
    for _ in range(60):
        if re.search(r"Page 1 / [1-9]", page.get_by_test_id("page-indicator").inner_text()): break
        time.sleep(0.5)
    time.sleep(2)
    log("report:", page.get_by_test_id("page-indicator").inner_text())
    page.screenshot(path=f"{D}/s9_report.png")
    page.get_by_role("button", name="next page").click(); time.sleep(2)
    page.screenshot(path=f"{D}/s10_report_p2.png")
    uid = page.url.split("/report/")[1].split("?")[0]
    csv = page.evaluate("u => fetch('/api/v1/ar/sessions/' + u + '/report.csv').then(r => r.text())", uid)
    row = [l for l in csv.splitlines() if "Heel" in l]
    log("manual point row:", row, "NOK persisted:", bool(row) and "NOK" in row[0])
    log("errors:", [e for e in errs if "GPU stall" not in e][:8] or "none")
    b.close()
