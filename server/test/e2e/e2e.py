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
            await el.click('[data-t=ki]'); await el.wait_for_selector('#keyList [data-k=azure] details[open]')
            await el.fill('#k_azure', 'abcdefgh12345678'); await el.select_option('#k_region', 'germanywestcentral')
            await el.click('#keyList [data-k=azure] [data-a=save]')
            await el.wait_for_function("document.querySelector('#keyList [data-k=azure] .kst').textContent.includes('5678')")
            await el.wait_for_function("document.querySelector('#keyList [data-k=azure] .kres').textContent.length>3")
            await el.screenshot(path='/tmp/e2e_keys.png', full_page=True)
            r = json.loads(urllib.request.urlopen(B + '/api/info').read()); assert r['tts']
            ok.append('Azure-Schlüssel im Eltern-Menü eingetragen: ' + await el.text_content('#keyList [data-k=azure] .kres'))
            el.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await el.click('#keyList [data-k=azure] [data-a=del]')
            await el.wait_for_function("document.querySelector('#keyList [data-k=azure] .kst').textContent.includes('nicht')")
            await el.click('[data-t=lib]')
            await el.click('#lib [aria-label="Offline speichern"]')
            await el.wait_for_function("document.querySelector('#lib').textContent.includes('offline gespeichert')")
            await el.wait_for_function("document.getElementById('offStat').textContent.startsWith('1 ')")
            await el.screenshot(path='/tmp/e2e_offline.png', full_page=True)
            ok.append('YouTube offline gespeichert: ' + await el.text_content('#offStat'))
            # Schule, Advent, Bilderrahmen auf der Eltern-Seite
            import shutil, tempfile; fdir = tempfile.mkdtemp(prefix='fotos-'); os.makedirs(fdir + '/2025', exist_ok=True)
            shutil.copy('/tmp/e2e_eltern.png', fdir + '/2025/bild.png'); shutil.copy('/tmp/e2e_keys.png', fdir + '/a.png')
            await el.click('[data-t=fam]'); await el.check('#schOn'); await el.fill('#schP4', 'Deutsch, Mathe, Sport'); await el.click('#saveSch')
            await el.fill('#advMsg', '10: Heute backen wir Plätzchen!'); await el.click('#saveAdv')
            await el.fill('#frDir', fdir); await el.click('#saveFr')
            await el.wait_for_function("document.getElementById('frState').textContent.includes('Fotos gefunden')")
            st = json.loads(urllib.request.urlopen(B + '/api/state').read())
            assert st['school']['on'] and st['school']['plan']['4'].startswith('Deutsch') and st['adventMsg']['10'].startswith('Heute'), st.get('school')
            ok.append('Eltern: Schule, Adventsbotschaft, Bilderrahmen – ' + await el.text_content('#frState'))
            await el.screenshot(path='/tmp/e2e_fam.png', full_page=True)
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
            # Echtes Wetter (hier Ersatz) bei „Was ziehe ich an?“
            await k.click('#homeBtn'); await k.click('[data-h="day"]', force=True); await k.click('[data-h="dress"]', force=True); await k.wait_for_timeout(600)
            assert 'Heute: 4°' in await k.text_content('#wxT'); ok.append('Wetter kommt vom Server')
            # Bild behalten -> Erinnerungen
            await k.click('#homeBtn'); await k.evaluate("__kb.start('malen')"); await k.wait_for_timeout(300)
            await k.mouse.move(400, 300); await k.mouse.down(); await k.mouse.move(500, 350); await k.mouse.up()
            await k.click('#pCov'); await k.wait_for_timeout(800); await k.click('#alOk')
            # Abenteuer geschafft
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="adv"]', force=True); await k.wait_for_timeout(300)
            await k.click('#advOk'); await k.click('#advSkip'); await k.wait_for_timeout(300); await k.click('#winBtn')
            # Lesen
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="read"]', force=True); await k.wait_for_timeout(300)
            await k.click('#rdDone'); await k.wait_for_timeout(500)
            assert await k.evaluate('__kb.S().read.ok') == 1; ok.append('Lese-Pate zählt')
            await k.wait_for_timeout(3500)  # Zustand wird gespeichert
            await el.click('[data-t="mem"]'); await el.wait_for_function("document.getElementById('memSum').textContent.includes('Bilder')")
            summ = await el.text_content('#memSum'); assert '1 Bilder' in summ and '1 Abenteuer' in summ, summ; ok.append('Erinnerungen: ' + summ)
            await el.wait_for_selector('#memPics img'); ok.append('Bild erscheint auf der Eltern-Seite')
            yb = await el.evaluate("fetch('jahrbuch').then(r=>r.text())"); assert 'Meine Abenteuer' in yb and 'Meine Bilder' in yb and 'Meine Aufnahmen' in yb and '<svg' in yb, yb[:300]; ok.append('Jahrbuch mit Bildern, Aufnahmen (QR) und Abenteuern')
            await el.click('[data-t="use"]'); await el.wait_for_selector('#useDays .item'); top = await el.text_content('#useTop'); assert 'min' in top, top; ok.append('Nutzung wird angezeigt')
            await el.click('[data-t="sys"]'); await el.wait_for_function("!/Lädt|Suche nach/.test(document.getElementById('upd').textContent)", timeout=20000); ok.append('Update-Bereich: ' + (await el.text_content('#upd'))[:70])
            # Familienmodus: Handy spielt mit
            ph = await b.new_page(viewport={'width': 390, 'height': 800}); ph.on('pageerror', lambda e: errs.append('HANDY ' + str(e)))
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="duo"]', force=True)
            await k.wait_for_function("document.querySelector('.qrbox img') && document.querySelector('.qrbox img').naturalWidth>0"); ok.append('QR-Code für das Handy')
            await ph.goto(B + '/mitspielen'); await ph.wait_for_selector('#st.on'); await k.wait_for_function("document.getElementById('duoP').textContent.includes('Papa')"); ok.append('Handy verbunden')
            await k.click('#duoG [data-t="jam"]'); await ph.wait_for_selector('.pad'); await ph.click('.pad >> nth=0')
            await k.wait_for_function("document.getElementById('jamWho') && document.getElementById('jamWho').textContent.includes('Papa')"); ok.append('Musik-Jam: Handy trommelt auf der Box')
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="duo"]', force=True); await k.wait_for_timeout(300); await k.click('#duoG .duok:not([data-t="jam"]):not([data-t="react"]) >> nth=0')
            await ph.wait_for_selector('.opts button'); await ph.wait_for_timeout(2500); c = await k.evaluate('__kb.duo().q.c'); await ph.click(f'.opts button >> nth={c}')
            await k.wait_for_function("__kb.duo().scores.Papa===1"); ok.append('Quiz-Duell: Papa punktet vom Handy')
            # Wissens-Duell: lange Antworten dürfen nicht aus den Feldern laufen (Box und Handy)
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="duo"]', force=True); await k.wait_for_timeout(300); await k.click('#duoG [data-t="wissen"]')
            await ph.wait_for_selector('.opts button'); await k.wait_for_selector('#duoO .op'); await k.wait_for_timeout(400)
            ovf = "()=>[...document.querySelectorAll(SEL)].filter(b=>b.scrollWidth>b.clientWidth+2||b.scrollHeight>b.clientHeight+2||[...b.querySelectorAll('*')].some(c=>{const r=c.getBoundingClientRect(),q=b.getBoundingClientRect();return r.right>q.right+2||r.left<q.left-2})).length"
            assert await k.evaluate(ovf.replace('SEL', "'#duoO .op'")) == 0, 'Box: Antworttext läuft aus dem Feld'
            assert await ph.evaluate(ovf.replace('SEL', "'.opts button'")) == 0, 'Handy: Antworttext läuft aus dem Feld'
            await k.screenshot(path='/tmp/duo_box.png'); await ph.screenshot(path='/tmp/duo_handy.png'); ok.append('Wissens-Duell: Antworten passen in die Felder')
            # Wer ist schneller: kein Vorsprung mehr, schnellere Reaktionszeit gewinnt (Handy misst selbst)
            await k.click('#homeBtn'); await k.click('[data-h="explore"]', force=True); await k.click('[data-w="duo"]', force=True); await k.wait_for_timeout(300); await k.click('#duoG [data-t="react"]')
            await k.wait_for_selector('#rct.go', timeout=15000); await ph.wait_for_function("document.getElementById('rb')&&document.getElementById('rb').textContent.includes('JETZT')")
            await ph.wait_for_timeout(80); await ph.click('#rb'); await k.wait_for_timeout(250); await k.click('#rct')
            await k.wait_for_function("__kb.duo().scores.Papa===1", timeout=5000); ok.append('Wer ist schneller: ohne Vorsprung, Handy gewinnt mit schnellerer Reaktion')
            # Sprachausgabe vom Server
            r = urllib.request.urlopen(B + '/api/tts?voice=erzaehler&text=Hallo'); assert r.headers['content-type'] == 'audio/wav'; ok.append('Sprachausgabe (espeak-ng) vom Server')
            await b.close()
    finally:
        srv.terminate(); srv.wait(5)
    for o in ok: print('ok   ', o)
    for e in errs: print('FEHLER', e)
    sys.exit(1 if errs else 0)
asyncio.run(main())
