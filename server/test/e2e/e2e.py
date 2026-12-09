"""Ende-zu-Ende-Test: Eltern-Seite und Kinder-Oberfläche gegen das echte Backend (mit echtem mpv)."""
import asyncio, json, os, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
HERE = os.path.dirname(__file__); PORT = 8099; B = f'http://127.0.0.1:{PORT}'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
AUDIO = os.environ.get('AUDIO', '/tmp/hoerspiel.mp3')
def post(p, body):
    r = urllib.request.Request(B + p, data=json.dumps(body).encode(), headers={'content-type': 'application/json'}, method='POST')
    return urllib.request.urlopen(r).status
async def main():
    srv = subprocess.Popen(['node', os.path.join(HERE, 'server.mjs')], stdout=subprocess.PIPE, env={**os.environ, 'PORT': str(PORT)}, text=True)
    line = srv.stdout.readline(); assert line.startswith('BEREIT'), line
    errs = []; ok = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
            # --- Eltern-Seite ---
            el = await b.new_page(viewport={'width': 400, 'height': 850})
            el.on('pageerror', lambda e: errs.append('ELTERN ' + str(e)))
            await el.goto(B + '/eltern'); await el.fill('#pin', '0000'); await el.click('#loginBtn'); await el.wait_for_selector('#app:not([hidden])')
            ok.append('Eltern-Login')
            await el.fill('#uplT', 'Testhörspiel'); await el.set_input_files('#upl', AUDIO)
            await el.wait_for_selector('#lib .item'); ok.append('MP3 hochgeladen')
            await el.fill('#addUrl', 'https://youtu.be/dQw4w9WgXcQ'); await el.click('#addBtn')
            await el.wait_for_function("document.querySelectorAll('#lib .item').length===2"); ok.append('YouTube-Link angelegt')
            await el.screenshot(path='/tmp/e2e_eltern.png', full_page=True)
            # --- Kinder-Oberfläche ---
            k = await b.new_page(viewport={'width': 800, 'height': 480})
            k.on('pageerror', lambda e: errs.append('KIND ' + str(e)))
            await k.goto(B + '/'); await k.wait_for_function('window.onBoxPlayer && document.querySelector("[data-h=hear]")')
            await k.wait_for_timeout(800)
            await k.click('[data-h="hear"]', force=True)
            await k.wait_for_selector('[data-s]'); titles = await k.eval_on_selector_all('[data-s]', 'e=>e.map(x=>x.getAttribute("aria-label"))')
            assert titles == ['Testhörspiel', 'Ein Hörspiel'], titles; ok.append('Kind sieht Bibliothek vom Server')
            await k.locator('[data-s]').first.click(force=True)
            await k.wait_for_timeout(3500)
            cur = await k.text_content('#plCur'); assert cur not in ('0:00', None), cur; ok.append('Wiedergabe läuft über mpv, Position ' + cur)
            await k.screenshot(path='/tmp/e2e_player.png')
            await k.click('#plPlay'); await k.wait_for_timeout(1500); c1 = await k.text_content('#plCur'); await k.wait_for_timeout(1500); c2 = await k.text_content('#plCur')
            assert c1 == c2, (c1, c2); ok.append('Pause hält an')
            # Zauberstab
            assert post('/api/wand', {'spell': 'schuetteln', 'token': 'stab'}) == 200
            await k.wait_for_selector('#fxLayer span', timeout=3000); ok.append('Zauberstab löst Konfetti aus')
            # Durchsage
            post('/api/event', {'type': 'announce', 'text': 'Essen ist fertig', 'token': 'teiltoken'})
            await k.wait_for_selector('#alert.on'); assert 'Essen' in await k.text_content('#alT'); await k.click('#alOk'); ok.append('Durchsage erscheint')
            # Eltern ändern Einstellungen -> Kind übernimmt
            await el.click('[data-t="set"]'); await el.fill('#kidName', 'Max'); await el.click('#saveSet'); await el.wait_for_timeout(800)
            kid = await k.evaluate('__kb.S().kidName'); assert kid == 'Max', kid; ok.append('Einstellung von der Eltern-Seite kommt an')
            await el.click('[data-t="fun"]'); await el.wait_for_selector('#mods [data-m]')
            await el.uncheck('#mods [data-m="tab.games"]'); await el.click('#saveFun'); await el.wait_for_timeout(800)
            await k.click('#homeBtn'); tiles = await k.eval_on_selector_all('[data-h]', 'e=>e.map(x=>x.dataset.h)')
            assert 'play' not in tiles, tiles; ok.append('Funktion ausgeblendet: ' + ','.join(tiles))
            # PIN am Kinder-Display über das Backend
            await k.click('#lock')
            for d in '1234': await k.click(f'#pKeys [data-k="{d}"]')
            await k.wait_for_timeout(400); assert await k.is_hidden('#parents') ; 
            await k.click('#pKeys [data-k="x"]'); await k.click('#lock')
            for d in '0000': await k.click(f'#pKeys [data-k="{d}"]')
            await k.wait_for_selector('#parents.on'); ok.append('PIN am Display prüft das Backend')
            await k.click('#pDone')
            # Lautstärke begrenzen
            await el.click('[data-t="set"]'); await el.eval_on_selector('#max', 'e=>{e.value=4;e.dispatchEvent(new Event("change"))}'); await el.wait_for_timeout(500)
            for _ in range(8): await k.keyboard.press('+')
            await k.wait_for_timeout(300); vol = await k.evaluate('__kb.S().vol'); assert vol <= 4, vol; ok.append(f'Lautstärke begrenzt auf {vol}')
            # Aufnahme hochladen und in Bibliothek sehen
            await k.evaluate("fetch('api/rec?title=Meine%20Geschichte%201',{method:'POST',headers:{'content-type':'audio/mpeg'},body:new Blob(['x'])})")
            await k.wait_for_timeout(600); await k.click('#homeBtn'); await k.click('[data-h="hear"]', force=True)
            assert await k.query_selector('[data-r]'), 'Aufnahme fehlt'; ok.append('Aufnahme erscheint in Hören')
            # Sprachausgabe vom Server
            r = urllib.request.urlopen(B + '/api/tts?voice=erzaehler&text=Hallo'); assert r.headers['content-type'] == 'audio/wav'; ok.append('Sprachausgabe (espeak-ng) vom Server')
            await b.close()
    finally:
        srv.terminate(); srv.wait(5)
    for o in ok: print('ok   ', o)
    for e in errs: print('FEHLER', e)
    sys.exit(1 if errs else 0)
asyncio.run(main())
