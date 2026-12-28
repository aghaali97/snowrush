"""Headless regression tests for SnowRush. Run: python tests/test_game.py"""
import json, pathlib, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
HOOK = "window.__snowRush=window.__snowSurfing={"

source = (ROOT / "index.html").read_text(encoding="utf-8")
assert source.count(HOOK) == 1, "test hook location not found in index.html"
page_file = pathlib.Path(tempfile.mkdtemp()) / "probe.html"
page_file.write_text(source.replace(
    HOOK, "window.__G=G;window.__tick=autoQualityTick;window.__tier=function(){return qualityTier};" + HOOK),
    encoding="utf-8")

failures = []
def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  {detail}"))
    if not ok:
        failures.append(name)

with sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader",
                                      "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    page = browser.new_page(viewport={"width": 412, "height": 800})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def load(query=""):
        page.goto(page_file.as_uri() + query)
        page.wait_for_function("window.__snowRushReady===true", timeout=180000)

    def ride(mode="course"):
        page.evaluate("m=>__snowRush.start(m,false)", mode)
        page.wait_for_function("__snowRush.state().mode==='riding'", timeout=180000)

    load()
    check("debug button hidden by default", page.query_selector("#btnReport") is None)
    ride()

    drops = page.evaluate("""()=>{const g=__snowRush,G=__G;return [[172,6],[1800,-5]].map(([s,u])=>{
      g.warp(s,u,18);let y=G.y;for(let i=0;i<300;i++){g.step(1/120,false);if(G.air)return y-G.y;y=G.y;}return 99;})}""")
    check("no drop at jump lip", all(d <= 0.01 for d in drops), drops)

    bad = page.evaluate("""()=>{const g=__snowRush,G=__G,bad=[];
      [[185,6],[520,-7],[690,7],[860,-8],[1020,8],[1150,-6],[1450,0],[1820,-5]].forEach(([s,u],n)=>[12,18,24].forEach(v=>{
        g.warp(s-6,u,v);G.lastLanding=null;let flew=false;
        for(let i=0;i<900;i++){g.step(1/120,false);if(G.air)flew=true;else if(flew)break;}
        if(!G.lastLanding||G.lastLanding.quality!=='Clean landing')bad.push({jump:n+1,speed:v,landing:G.lastLanding});}));
      return bad}""")
    check("all 8 jumps land clean with no input", not bad, bad)

    for how in ["key", "touch"]:
        air = page.evaluate("""how=>{const g=__snowRush,G=__G,btn=document.getElementById('btnJump');
          const ev=d=>how==='key'?window.dispatchEvent(new KeyboardEvent(d?'keydown':'keyup',{code:'Space'}))
            :btn.dispatchEvent(new PointerEvent(d?'pointerdown':'pointerup',{pointerId:7,bubbles:true}));
          g.warp(800,9,14);for(let i=0;i<30;i++)g.step(1/120,false);if(!G.grind)return false;
          ev(true);for(let i=0;i<20;i++)g.step(1/120,false);ev(false);g.step(1/120,false);return G.air&&!G.grind}""", how)
        check(f"jump off rail ({how})", air)

    kept = page.evaluate("""()=>{const g=__snowRush,G=__G,k=t=>window.dispatchEvent(new KeyboardEvent(t,{code:'Space'}));
      g.warp(796,9,14);G.air=true;G.y+=1;G.vy=0;k('keydown');k('keyup');
      for(let i=0;i<200;i++){g.step(1/120,false);if(G.grind){for(let j=0;j<10;j++)g.step(1/120,false);return !!G.grind}}return false}""")
    check("mid-air tap does not throw rider off next rail", kept)

    ride("endless"); page.keyboard.press("r")
    check("R keeps Endless mode", page.evaluate("__snowRush.state().endless"))

    mode = page.evaluate("""()=>{__snowRush.start('course',false);
      const k=()=>window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP'}));k();k();return __snowRush.state().mode}""")
    check("pause during countdown resumes countdown", mode == "countdown", mode)

    def finish(seconds):
        ride()
        page.evaluate("""t=>{__snowRush.warp(1998,0,20);__G.time=t;for(let i=0;i<60;i++)__snowRush.step(1/120,false)}""", seconds)
        return page.evaluate("__G.best")
    first = finish(90); load(); second = finish(120)
    check("best time survives reload", abs(second - first) < 0.01, (first, second))

    load(); ride()
    tiers = page.evaluate("""()=>{let t=performance.now()+1e5;for(let i=0;i<12;i++)__tick(0.1,t);
      const a=__tier();__snowRush.start('course',false);return [a,__tier()]}""")
    check("graphics tier is remembered", tiers[0] == tiers[1], tiers)

    load("?debug=1"); ride()
    page.evaluate("__snowRush.warp(172,6,18)")
    page.wait_for_function("JSON.parse(__snowReport()).events.some(e=>e.type==='landing')", timeout=120000)
    report = json.loads(page.evaluate("__snowReport()"))
    check("debug report has takeoff, landing and frame stats",
          any(e["type"] == "takeoff" for e in report["events"]) and report["performance"]["course"] is not None)
    page.click("#btnReport")
    check("copy button responds", page.evaluate(
        "document.getElementById('btnReport').textContent!=='Copy report'||document.getElementById('reportBox').style.display==='block'")
        or page.wait_for_function("document.getElementById('btnReport').textContent!=='Copy report'", timeout=10000) is not None)
    page.screenshot(path=str(page_file.parent / "debug.png"))
    print("screenshot:", page_file.parent / "debug.png")
    check("no page errors", not errors, errors)
    browser.close()

sys.exit(1 if failures else 0)
