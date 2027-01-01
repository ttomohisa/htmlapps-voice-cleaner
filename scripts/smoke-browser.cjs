/* End-to-end proof of GTCRN audio processing in a real Chromium-family browser.
 * Install playwright-core as a CI-only tool; no runtime package is downloaded.
 */
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { chromium, webkit } = require(path.resolve('.browser-smoke/node_modules/playwright-core'));
const root = path.resolve('dist');
const candidates = [
  process.env.CHROME_PATH,
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
  process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium'
].filter(Boolean);
function pcmWav(seconds = 2, rate = 16000) {
  const count = Math.ceil(seconds * rate);
  const wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36);
  wav.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const voice = Math.sin(2 * Math.PI * 225 * t) * 0.24;
    const noise = Math.sin(2 * Math.PI * 1100 * t) * 0.05;
    wav.writeInt16LE(Math.round((voice + noise) * 32767), 44 + i * 2);
  }
  return wav;
}

async function checkPlayhead(slider, fraction) {
  const { id, clearance, offset, fullWidth } = await slider.evaluate((input, fraction) => {
    const frame = input.closest('.wave-wrap');
    const canvas = frame.querySelector('canvas').getBoundingClientRect();
    const head = frame.querySelector('.wave-playhead');
    const line = head.getBoundingClientRect();
    const knob = getComputedStyle(head, '::before');
    // The centered knob includes a white border outside its colored disc.
    const border = knob.boxSizing === 'border-box' ? 0
      : parseFloat(knob.borderLeftWidth) + parseFloat(knob.borderRightWidth);
    const radius = (parseFloat(knob.width) + border) / 2;
    const center = line.left + line.width / 2;
    const left = frame.getBoundingClientRect().left + frame.clientLeft;
    const right = left + frame.clientWidth;
    const hitArea = input.getBoundingClientRect();
    return {
      id: input.id,
      clearance: Math.min(center - left, right - center) - radius,
      offset: center - (canvas.left + canvas.width * fraction),
      fullWidth: hitArea.left <= left && hitArea.right >= right
    };
  }, fraction);
  assert.ok(clearance >= 0, `${id}: clipped playhead at ${fraction} (clearance ${clearance}px)`);
  assert.ok(Math.abs(offset) < 1, `${id}: playhead off by ${offset}px at ${fraction}`);
  assert.ok(fullWidth, id + ': the edges must still be seekable');
}

async function checkComparison(page, selected) {
  for (const track of ['original', 'cleaned']) {
    const button = page.locator('#' + track + 'Toggle');
    assert.equal(await button.getAttribute('aria-pressed'), String(track === selected), track + ' pressed state');
    assert.equal(await button.evaluate(el => el.classList.contains('is-active')), track === selected, track + ' highlight');
  }
}

// Loading over localhost misses restrictions on workers in a file:// document.
async function checkOfflineExport(browser, filename, locale, expectedWav) {
  const context = await browser.newContext({ locale, acceptDownloads: true });
  const issues = [];
  try {
    // WebKit also blocks file: navigation when offline emulation is on.
    const isWebKit = browser.browserType() === webkit;
    if (isWebKit) {
      await context.route(/^https?:/i, route => route.abort());
      await context.routeWebSocket(/.*/, socket => {
        issues.push(socket.url());
        return socket.close();
      });
    } else {
      await context.setOffline(true);
    }
    context.on('request', request => {
      if (/^https?:/i.test(request.url())) issues.push(request.url());
    });
    const page = await context.newPage();
    page.on('pageerror', error => issues.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') issues.push(message.text());
    });
    await page.goto(pathToFileURL(path.join(root, filename)).href);
    await page.locator('#fileInput').setInputFiles({
      name: 'offline.take.02.wav', mimeType: 'audio/wav', buffer: pcmWav()
    });
    if (!isWebKit) assert.equal(await page.evaluate(() => navigator.onLine), false);
    await page.locator('#previewButton').click();
    await page.waitForFunction(() => !document.querySelector('#resultSection').hidden ||
      document.querySelector('#processError').textContent.trim(), null, { timeout: 45000 });
    assert.equal(await page.locator('#processError').textContent(), '', filename + ': preview failed, ' + issues.join(', '));
    assert.ok(await page.locator('#saveButton').isDisabled(), 'A preview is not a full export');
    await checkComparison(page, 'original');
    await page.locator('#cleanedToggle').click();
    await checkComparison(page, 'cleaned');
    await page.locator('#languageButton').click();
    assert.equal(await page.locator('html').getAttribute('lang'), locale === 'ja-JP' ? 'en' : 'ja');
    await checkComparison(page, 'cleaned');
    await page.locator('#processButton').click();
    await page.waitForFunction(() => !document.querySelector('#saveButton').disabled ||
      document.querySelector('#processError').textContent.trim(), null, { timeout: 45000 });
    assert.equal(await page.locator('#processError').textContent(), '', filename + ': processing failed');
    await checkComparison(page, 'original');
    const output = page.locator('#outputFilename');
    assert.equal(await output.inputValue(), 'offline.take.02-cleaned');
    for (const [edited, expected] of [
      [null, 'offline.take.02-cleaned.wav'],
      ['mix.rev.3', 'mix.rev.3.wav'],
      ['mix.rev.3.WAV', 'mix.rev.3.wav']
    ]) {
      if (edited !== null) await output.fill(edited);
      const download = page.waitForEvent('download', { timeout: 10000 });
      await page.locator('#saveButton').click();
      const saved = await download;
      assert.equal(saved.suggestedFilename(), expected);
      const result = fs.readFileSync(await saved.path());
      assert.equal(result.toString('ascii', 0, 4), 'RIFF');
      assert.equal(result.length, pcmWav().length);
      expectedWav ??= result;
      assert.ok(result.equals(expectedWav), filename + ': WAV differs from the reference export');
    }
    const hasMap = await page.evaluate(async () =>
      /sourceMappingURL=/.test(await window.StandaloneAssets.textAsync('gtcrn-wasm', 'main')));
    assert.equal(hasMap, false, 'The worker script must not reference an external source map');
    assert.deepEqual(issues, [], filename + ': unexpected network request or browser error');
    console.log('[PASS] Offline file preview, filenames and WAV export for ' + filename);
    return expectedWav;
  } finally {
    await context.close();
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(path.join(root, 'index.html')).pipe(res);
  } else {
    res.writeHead(404); res.end();
  }
});
(async () => {
  let browser;
  const logs = [];
  try {
    assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Standalone HTML missing');
    if (process.argv.includes('--webkit')) {
      browser = await webkit.launch();
      console.log('WebKit', browser.version(), process.platform);
      const wav = await checkOfflineExport(browser, 'index.html', 'ja-JP');
      await checkOfflineExport(browser, 'index.self-extract.html', 'en-US', wav);
      return;
    }
    const executablePath = candidates.find((candidate) => fs.existsSync(candidate));
    assert.ok(executablePath, 'Chrome/Edge executable was not found on this runner');
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 980, height: 800 }, acceptDownloads: true });
    page.on('pageerror', (error) => logs.push('JS: ' + String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') logs.push('console: ' + message.text());
    });
    page.on('request', (request) => {
      const url = request.url();
      if (url.startsWith('http') && !url.startsWith(origin)) logs.push('unexpected external request: ' + url);
    });
    await page.goto(origin + '/index.html', { waitUntil: 'load', timeout: 20000 });
    assert.ok(await page.locator('.page-intro').isVisible(), 'Desktop hero remains visible on empty page');
    await page.locator('#fileInput').setInputFiles({
      name: 'test-speech-with-noise.wav',
      mimeType: 'audio/wav',
      buffer: pcmWav()
    });
    await page.waitForFunction(() => {
      const b = document.querySelector('#processButton');
      const e = document.querySelector('#sourceError');
      return (b && !b.disabled) || (e && e.textContent.trim().length > 0);
    }, null, { timeout: 20000 });
    const decodeError = await page.locator('#sourceError').textContent();
    assert.equal(decodeError, '', 'Input decode failed: ' + decodeError);
    assert.ok(await page.locator('.page-intro').isVisible(), 'Desktop hero remains visible after loading audio');
    const sourceSeek = page.locator('#sourceWaveSeek');
    assert.ok(await sourceSeek.isEnabled(), 'Source waveform seek bar must be enabled');
    await checkPlayhead(sourceSeek, 0);
    await sourceSeek.evaluate(el => {
      el.value=String(Number(el.max)/2);
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.waitForFunction(()=>Math.abs(document.querySelector('#sourceAudio').currentTime - 1)<0.12,null,{timeout:10000});
    assert.match(await page.locator('#sourceWaveDuration').textContent(),/0:01 \/ 0:02/);
    await checkPlayhead(sourceSeek, 0.5);
    await sourceSeek.focus();
    await page.keyboard.press('Home');
    await page.waitForFunction(()=>document.querySelector('#sourceAudio').currentTime<0.10,null,{timeout:10000});
    await page.keyboard.press('End');
    await page.waitForFunction(()=>document.querySelector('#sourceAudio').currentTime>1.8,null,{timeout:10000});
    await checkPlayhead(sourceSeek, 1);
    await page.keyboard.press('Home');
    await page.locator('#processButton').click();
    await page.waitForFunction(() => {
      const result = document.querySelector('#resultSection');
      const error = document.querySelector('#processError');
      // The error container is hidden by CSS when empty; its 'hidden' property is always false.
      // Wait for actual content or a completed result instead of returning immediately.
      return (result && !result.hidden) || (error && error.textContent.trim().length > 0);
    }, null, { timeout: 45000 });
    const processError = await page.locator('#processError').textContent();
    assert.equal(processError, '', 'GTCRN failed: ' + processError);
    assert.ok(await page.locator('#resultSection').isVisible(), 'Cleaned result is not visible');
    const beforeSeek=page.locator('#beforeWaveSeek');
    const afterSeek=page.locator('#afterWaveSeek');
    assert.ok(await beforeSeek.isEnabled() && await afterSeek.isEnabled(), 'Comparison waveforms must be seekable');
    await checkPlayhead(beforeSeek, 0);
    await checkPlayhead(afterSeek, 0);
    await afterSeek.evaluate(el=>{
      el.value=String(Number(el.max)/2);
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.waitForFunction(()=>Math.abs(document.querySelector('#resultAudio').currentTime - 1)<0.12,null,{timeout:10000});
    assert.ok(Math.abs(Number(await beforeSeek.inputValue())-Number(await afterSeek.inputValue()))<0.12,'Both waveform positions should agree');
    const switchingPositions = await page.locator('#cleanedToggle').evaluate(button => {
      const positions = () => Array.from(document.querySelectorAll('.wave-compare .wave-seek'), input => input.valueAsNumber);
      button.click();
      // Reproduce a timeupdate at zero before the new track's metadata arrives.
      document.querySelector('#resultAudio').dispatchEvent(new Event('timeupdate'));
      const loading = positions();
      document.querySelector('#originalToggle').click();
      return [loading, positions()];
    });
    assert.deepEqual(switchingPositions, [[1, 1], [1, 1]], 'Both playheads must hold their position across rapid switches');
    await page.locator('#cleanedToggle').click();
    await page.waitForFunction(()=>document.querySelector('#cleanedToggle').classList.contains('is-active') && Math.abs(document.querySelector('#resultAudio').currentTime - 1)<0.15,null,{timeout:10000});
    await checkPlayhead(beforeSeek, 0.5);
    await checkPlayhead(afterSeek, 0.5);
    await page.setViewportSize({width:320,height:640});
    await sourceSeek.click();
    for (const seek of [sourceSeek, beforeSeek, afterSeek]) await checkPlayhead(seek, 0.5);
    for (const [key, slider, fraction] of [['End', beforeSeek, 1], ['Home', afterSeek, 0]]) {
      await sourceSeek.press(key);
      await slider.press(key);
      for (const seek of [sourceSeek, beforeSeek, afterSeek]) await checkPlayhead(seek, fraction);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at 320px');
    }
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator('.page-intro').isHidden(), 'Phone hero should disappear after audio loads');
    assert.ok(await page.locator('#sourceSection').isVisible(), 'Audio panel remains visible without hero');
    await beforeSeek.scrollIntoViewIfNeeded();
    await beforeSeek.click(); // Native touch-sized slider interaction at the center.
    await page.waitForFunction(()=>Math.abs(document.querySelector('#resultAudio').currentTime - 1)<0.2,null,{timeout:10000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Unexpected horizontal scroll on mobile');
    const waveform = await page.locator('#afterWaveCanvas').evaluate(el => !!el.width && !!el.height);
    assert.ok(waveform, 'Cleaned waveform missing');
    const downloadStarted = page.waitForEvent('download', { timeout: 10000 });
    await page.locator('#mobileSaveButton').click(); // Mobile fixed save action remains usable while the seek bar is on screen.
    const download = await downloadStarted;
    const wavData = fs.readFileSync(await download.path());
    assert.equal(wavData.toString('ascii', 0, 4), 'RIFF', 'WAV RIFF header missing');
    assert.equal(wavData.toString('ascii', 8, 12), 'WAVE', 'WAV format header missing');
    assert.equal(wavData.readUInt32LE(24), 16000, 'Incorrect WAV sample rate');
    assert.ok(wavData.length > 32000, 'Exported WAV contains too little audio');
    await checkOfflineExport(browser, 'index.html', 'ja-JP', wavData);
    await checkOfflineExport(browser, 'index.self-extract.html', 'en-US', wavData);

    // Browser back/forward cache must not revoke the audio Blob URLs.
    await page.evaluate(()=>{
      const transition=new PageTransitionEvent('pagehide',{persisted:true});
      window.dispatchEvent(transition);
      document.querySelector('#sourceAudio').load();
      document.querySelector('#resultAudio').load();
    });
    await page.waitForFunction(()=>document.querySelector('#sourceAudio').readyState>=1
      && document.querySelector('#resultAudio').readyState>=1,null,{timeout:10000});
    assert.equal(await page.locator('#sourceAudio').evaluate(el=>el.error?.code||0),0,'Source URL must survive BFCache');
    assert.equal(await page.locator('#resultAudio').evaluate(el=>el.error?.code||0),0,'Result URL must survive BFCache');

    // A preview made after a full result must not silently replace its saved WAV.
    await page.locator('#outputFilename').fill('review-copy');
    await sourceSeek.evaluate(el=>{
      el.value='1.1';
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.waitForFunction(()=>document.querySelector('#sourceAudio').currentTime>1.0);
    await page.locator('#previewButton').click();
    await page.waitForFunction(()=>{
      const text=document.querySelector('#saveScope')?.textContent||'';
      return text.includes('previous')||text.includes('前回');
    },null,{timeout:45000});
    assert.ok(await page.locator('#mobileSaveButton').isEnabled(),'Preview must retain the last full WAV');
    const saveAfterPreview=page.waitForEvent('download',{timeout:10000});
    await page.locator('#mobileSaveButton').click();
    const retained=await saveAfterPreview;
    assert.equal(retained.suggestedFilename(),'review-copy.wav','Edited filename must be respected');
    assert.equal(fs.readFileSync(await retained.path()).length,wavData.length,'A preview must not truncate the full WAV');

    // A completed playback position must still produce a usable preview.
    await sourceSeek.focus();
    await page.keyboard.press('End');
    await page.waitForFunction(()=>document.querySelector('#sourceAudio').currentTime>=1.98);
    await page.locator('#previewButton').click();
    await page.waitForFunction(()=>{
      const result=document.querySelector('#resultContext')?.textContent||'';
      return result.includes('0:00')&&result.includes('0:02')&&document.querySelector('#mobileProcessing').hidden;
    },null,{timeout:45000});
    assert.ok(await page.locator('#resultSection').isVisible(),'Preview at playback end must produce a result');
    assert.ok(await page.locator('#mobileSaveButton').isEnabled(),'Full WAV remains saveable after end-of-playback preview');

    // Invalid replacement and canceled valid replacement leave the existing result intact.
    await page.locator('#fileInput').setInputFiles({
      name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from('not audio')
    });
    await page.waitForFunction(()=>document.querySelector('#sourceError').textContent.trim().length>0);
    assert.equal(await page.locator('#sourceName').textContent(),'test-speech-with-noise.wav');
    assert.ok(await page.locator('.page-intro').isHidden(),'Invalid replacement must not reveal the hero');
    assert.ok(await page.locator('#mobileSaveButton').isEnabled(),'Decode failure must retain full result');
    assert.equal(await page.locator('#outputFilename').inputValue(),'review-copy');
    const alternate={name:'replacement.wav',mimeType:'audio/wav',buffer:pcmWav(3)};
    await page.locator('#fileInput').setInputFiles(alternate);
    await page.locator('#appConfirmDialog').waitFor({state:'visible'});
    await page.locator('#appConfirmCancel').click();
    assert.equal(await page.locator('#sourceName').textContent(),'test-speech-with-noise.wav');
    assert.ok(await page.locator('#mobileSaveButton').isEnabled(),'Cancel replacement must retain full result');
    assert.equal(await page.locator('#outputFilename').inputValue(),'review-copy');
    // The close icon must behave like Cancel and preserve the current work.
    await page.locator('#fileInput').setInputFiles(alternate);
    await page.locator('#appConfirmDialog').waitFor({state:'visible'});
    await page.locator('#appConfirmClose').click();
    await page.locator('#appConfirmDialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#sourceName').textContent(),'test-speech-with-noise.wav');
    assert.equal(await page.locator('#outputFilename').inputValue(),'review-copy');
    assert.ok(await page.locator('#mobileSaveButton').isEnabled(),'Close replacement must preserve full WAV');
    await page.locator('#fileInput').setInputFiles(alternate);
    await page.locator('#appConfirmDialog').waitFor({state:'visible'});
    await page.locator('#appConfirmOk').click();
    await page.waitForFunction(()=>document.querySelector('#sourceName').textContent==='replacement.wav'
      && document.querySelector('#resultSection').hidden);
    assert.ok(await page.locator('#mobileSaveButton').isDisabled(),'Accepted replacement must clear the old WAV');

    // After the first file/recording, the microphone action must remain reachable.
    const fakeMicWav=pcmWav(.6).toString('base64');
    await page.evaluate((audioBase64)=>{
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>({
        getTracks:()=>[{stop(){}}]
      })});
      window.MediaRecorder=class {
        static isTypeSupported(){return false;}
        constructor(){this.state='inactive';this.mimeType='audio/wav';}
        start(){this.state='recording';}
        stop(){
          this.state='inactive';
          const bin=atob(audioBase64);
          const bytes=Uint8Array.from(bin,ch=>ch.charCodeAt(0));
          queueMicrotask(()=>{
            this.ondataavailable?.({data:new Blob([bytes],{type:'audio/wav'})});
            this.onstop?.();
          });
        }
      };
    },fakeMicWav);
    await page.locator('#recordAgainButton').click();
    await page.waitForFunction(()=>document.querySelector('#recordAgainButton').classList.contains('is-recording'));
    assert.match(await page.locator('#recordAgainButtonLabel').textContent(),/Stop recording|録音を停止/);
    await page.locator('#recordAgainButton').click();
    await page.locator('#appConfirmDialog').waitFor({state:'visible',timeout:15000});
    await page.locator('#appConfirmCancel').click();
    assert.equal(await page.locator('#sourceName').textContent(),'replacement.wav',
      'Declining rerecorded audio must preserve existing source');
    assert.ok(await page.locator('#recordAgainButton').isEnabled(),'Recording remains reachable after canceling replacement');

    // Simulate a Worker delivering a queued completion after termination. Only the new run owns the result.
    await page.evaluate(()=>{
      window.__fakeWorkers=[];
      window.Worker=class {
        constructor(){this.id=window.__fakeWorkers.length+1;window.__fakeWorkers.push(this);}
        postMessage(msg){
          const count=this.id===1?16000:msg.pcmBuffer.byteLength/4;
          const output=new Float32Array(count);
          setTimeout(()=>this.onmessage?.({data:{type:'done',buffer:output.buffer}}),this.id===1?180:30);
        }
        terminate(){this.terminated=true;}
      };
    });
    assert.match(await page.locator('#mobileProcessLabel').textContent(),/Try 10 sec|10秒試す/);
    assert.ok(await page.locator('#processButton').isVisible(),'Direct full-file action remains available on phones');
    await page.locator('#mobileProcessButton').click();
    await page.waitForFunction(()=>window.__fakeWorkers.length===1);
    assert.ok(await page.locator('#mobileProcessing').isVisible(),'Processing progress is visible in fixed phone bar');
    assert.ok(await page.locator('#mobileCancelButton').isVisible(),'Phone cancellation is reachable without scrolling');
    assert.ok(await page.locator('#mobileProcessButton').isHidden(),'Processing replaces the phone action bar');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Phone progress does not overflow horizontally');
    await page.locator('#mobileCancelButton').click();
    assert.ok(await page.locator('#mobileProcessing').isHidden(),'Phone cancel returns to normal actions');
    assert.ok(await page.locator('#resultSection').isHidden(),'Cancel should keep the new source without results');
    assert.match(await page.locator('#mobileProcessLabel').textContent(),/Try 10 sec|10秒試す/);
    await page.locator('#mobileProcessButton').click();
    await page.waitForFunction(()=>!document.querySelector('#resultSection').hidden && document.querySelector('#resultSubtitle').textContent.match(/10.second preview|10秒プレビュー/) && document.querySelector('#mobileProcessing').hidden,null,{timeout:10000});
    assert.ok(await page.locator('#mobileSaveButton').isDisabled(),'Preview does not permit saving a partial WAV');
    assert.match(await page.locator('#mobileProcessLabel').textContent(),/Clean all|全体を処理/);
    await page.locator('#mobileProcessButton').click();
    await page.waitForFunction(()=>document.querySelector('#resultContext').textContent.includes('0:03') && !document.querySelector('#mobileSaveButton').disabled);
    await page.waitForTimeout(220);
    assert.ok((await page.locator('#resultContext').textContent()).includes('0:03'),'Late canceled Worker overwrote the current run');
    assert.ok(await page.locator('#mobileSaveButton').isEnabled());
    assert.deepEqual(logs.filter(line=>line.startsWith('JS:')),[],'Unexpected page errors');
    assert.ok(logs.every(line => !line.startsWith('unexpected external request:')), 'Runtime requested external network');
    console.log('[PASS] GTCRN/WAV, preview retention, replacement protection, stale Worker and offline checks.');

    // Exercise the real GTCRN model on a public-domain recorded human voice,
    // with deterministic fan/hiss overlay. This is an objective regression,
    // not a subjective intelligibility or microphone quality assessment.
    const voicePage=await browser.newPage({viewport:{width:980,height:780},acceptDownloads:true});
    try{
      const crypto=require('node:crypto');
      const fixtureBase64=fs.readFileSync(path.resolve('tests/fixtures/jfk-public-domain.wav.base64'),'utf8');
      const speechWav=Buffer.from(fixtureBase64,'base64');
      assert.equal(crypto.createHash('sha256').update(speechWav).digest('hex'),
        '59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e',
        'Public-domain voice fixture was corrupted');
      const readMono16=(buffer)=>{
        assert.equal(buffer.toString('ascii',0,4),'RIFF');
        assert.equal(buffer.toString('ascii',8,12),'WAVE');
        assert.equal(buffer.readUInt16LE(20),1,'Fixture must be PCM');
        assert.equal(buffer.readUInt16LE(22),1,'Fixture must be mono');
        assert.equal(buffer.readUInt32LE(24),16000,'Fixture must be 16 kHz');
        const dataStart=(()=>{
          let pos=12;
          while(pos+8<=buffer.length){
            const size=buffer.readUInt32LE(pos+4);
            if(buffer.toString('ascii',pos,pos+4)==='data')return {offset:pos+8,size};
            pos+=8+size+(size%2);
          }
          throw new Error('Missing WAV data chunk');
        })();
        const len=dataStart.size/2;
        assert.ok(len>16000*3 && dataStart.offset+dataStart.size<=buffer.length);
        const pcm=new Float32Array(len);
        for(let i=0;i<len;i++)pcm[i]=buffer.readInt16LE(dataStart.offset+i*2)/32768;
        return pcm;
      };
      const reference=readMono16(speechWav);
      const noisy=new Float32Array(reference.length);
      let seed=13579;
      for(let i=0;i<reference.length;i++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const hiss=(seed/4294967296-.5)*.022;
        const fan=.045*Math.sin(2*Math.PI*120*i/16000)+.015*Math.sin(2*Math.PI*1010*i/16000);
        noisy[i]=Math.max(-.995,Math.min(.995,reference[i]*.72+fan+hiss));
      }
      const mixedWav=Buffer.alloc(44+noisy.length*2);
      mixedWav.write('RIFF',0);mixedWav.writeUInt32LE(mixedWav.length-8,4);
      mixedWav.write('WAVEfmt ',8);mixedWav.writeUInt32LE(16,16);
      mixedWav.writeUInt16LE(1,20);mixedWav.writeUInt16LE(1,22);
      mixedWav.writeUInt32LE(16000,24);mixedWav.writeUInt32LE(32000,28);
      mixedWav.writeUInt16LE(2,32);mixedWav.writeUInt16LE(16,34);
      mixedWav.write('data',36);mixedWav.writeUInt32LE(noisy.length*2,40);
      for(let i=0;i<noisy.length;i++)mixedWav.writeInt16LE(Math.round(noisy[i]*32767),44+i*2);
      await voicePage.goto(origin+'/index.html',{waitUntil:'load',timeout:20000});
      await voicePage.locator('#fileInput').setInputFiles({
        name:'recorded-speech-with-fan.wav',mimeType:'audio/wav',buffer:mixedWav
      });
      await voicePage.waitForFunction(()=>!document.querySelector('#processButton').disabled,null,{timeout:30000});
      await voicePage.locator('#processButton').click();
      await voicePage.waitForFunction(()=>!document.querySelector('#saveButton').disabled ||
        document.querySelector('#processError').textContent.trim().length>0,null,{timeout:90000});
      assert.equal(await voicePage.locator('#processError').textContent(),'','Voice sample denoising failed');
      const saved=voicePage.waitForEvent('download',{timeout:15000});
      await voicePage.locator('#saveButton').click();
      const cleaned=readMono16(fs.readFileSync(await (await saved).path()));
      assert.equal(cleaned.length,reference.length,'Voice sample must retain its duration');
      const measure=(array,mask)=>{
        let sum=0,peak=0,count=0;
        const frameSize=640;
        for(let start=0;start<array.length;start+=frameSize){
          const end=Math.min(start+frameSize,array.length);
          let refPower=0;
          for(let i=start;i<end;i++)refPower+=reference[i]*reference[i];
          const rms=Math.sqrt(refPower/(end-start));
          if(mask==='speech' && rms<.035 || mask==='quiet' && rms>.012)continue;
          for(let i=start;i<end;i++){const v=array[i];sum+=v*v;peak=Math.max(peak,Math.abs(v));count++;}
        }
        return {rms:Math.sqrt(sum/Math.max(1,count)),peak,count};
      };
      const speechInput=measure(noisy,'speech'),speechOutput=measure(cleaned,'speech');
      const quietInput=measure(noisy,'quiet'),quietOutput=measure(cleaned,'quiet');
      assert.ok(speechOutput.count>1000,'Recorded speech test needs active speech');
      assert.ok(speechOutput.rms>.006,'Denoising unexpectedly removed recorded speech');
      assert.ok(speechOutput.peak<=.999,'Denoised WAV has clipped peaks');
      assert.ok(quietOutput.rms<quietInput.rms*1.5,'Noise-only portions must not become substantially louder');
      console.log('[PASS] Recorded human speech and fan-noise GTCRN processing. Levels:',
        JSON.stringify({
          speechInputRms:speechInput.rms.toFixed(4),speechOutputRms:speechOutput.rms.toFixed(4),
          fanInputRms:quietInput.rms.toFixed(4),fanOutputRms:quietOutput.rms.toFixed(4),
          outputPeak:speechOutput.peak.toFixed(4)
        }));
    }finally{await voicePage.close();}

    // Delay first-time engine setup, then cancel before the Worker could begin.
    const slowPage=await browser.newPage({viewport:{width:980,height:800}});
    try{
      await slowPage.addInitScript(()=>{
        window.__startedWorkers=0;
        window.Worker=class{
          constructor(){window.__startedWorkers++;}
          postMessage(){} terminate(){}
        };
      });
      await slowPage.goto(origin+'/index.html',{waitUntil:'load'});
      await slowPage.locator('#fileInput').setInputFiles({
        name:'engine-cancel.wav',mimeType:'audio/wav',buffer:pcmWav(1)
      });
      await slowPage.waitForFunction(()=>!document.querySelector('#processButton').disabled);
      // Dispatch both actions within one browser task, before the first runtime await can settle.
      await slowPage.evaluate(()=>{
        const run=document.querySelector('#processButton');
        const cancel=document.querySelector('#cancelButton');
        run.click();
        if(cancel.disabled)throw new Error('Engine startup did not enable cancellation');
        cancel.click();
        if(run.disabled)throw new Error('Cancellation did not restore the action');
        if(!document.querySelector('#resultSection').hidden)throw new Error('Canceled run exposed a result');
        run.click();
      });
      await slowPage.waitForFunction(()=>window.__startedWorkers>=1,null,{timeout:45000});
      // A late canceled startup must not start its own Worker in addition to the new run.
      await slowPage.waitForTimeout(500);
      assert.equal(await slowPage.evaluate(()=>window.__startedWorkers),1,
        'Canceled engine startup began a stale Worker alongside the current run');
      assert.ok(await slowPage.locator('#resultSection').isHidden());
      console.log('[PASS] Cancel during first-time engine preparation.');
    }finally{await slowPage.close();}

  } catch (error) {
    console.error('[FAIL] Browser audio smoke test:', error.stack || error);
    for (const line of logs) console.error('  ' + line);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})();
