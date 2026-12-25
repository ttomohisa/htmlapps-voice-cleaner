'use strict';
// Focused native layout test. Only synthetic data; no clipboard/camera/permission use.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const cfg={"slug": "voice-cleaner", "bp": 600, "nav": "#appMobileBottomBar"};
const {execFileSync}=require('node:child_process'),os=require('node:os');
const baselineCommit='f496ed32d1c95f726b68ff6595b1e1e732c4734b';
const evidence=path.resolve('test-results/mobile-layout');
async function bounds(locator,width,height,label,vertical=true){const r=await locator.boundingBox();assert.ok(r&&r.x>=-1&&r.x+r.width<=width+1&&(!vertical||(r.y>=-1&&r.y+r.height<=height+1)),label+': bounds '+JSON.stringify(r));}
async function main(){fs.mkdirSync(evidence,{recursive:true});const browser=await chromium.launch();
try{
// The original app has no modal document lock. Verify that behavior once from its immutable official build.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'voice-cleaner-base-'));
try{execFileSync('git',['worktree','add','--detach',dir,baselineCommit]);execFileSync('pwsh',['-NoProfile','-File',path.join(dir,'build-standalone.ps1'),'-SkipSelfExtract'],{stdio:'pipe'});const file=path.join(dir,'dist/index.html');const context=await browser.newContext({viewport:{width:601,height:568},locale:'ja',reducedMotion:'reduce'});try{const page=await context.newPage();await page.goto(pathToFileURL(file).href);await page.locator('#helpButton').click();const box=await page.locator('#helpDialog').boundingBox();assert.ok(box.y>1);const before=await page.evaluate(()=>scrollY);await page.mouse.move(1,1);await page.mouse.wheel(0,400);await page.waitForTimeout(100);const after=await page.evaluate(()=>scrollY);assert.ok(after>before,'immutable base already permits backdrop document scrolling');console.log('IMMUTABLE_BASELINE '+baselineCommit+' background scroll '+JSON.stringify({before,after}));}finally{await context.close();}}finally{execFileSync('git',['worktree','remove','--force',dir]);}
const cases=[];for(const language of ['ja','en'])for(const [width,height]of [[1360,900],[cfg.bp+1,568],[cfg.bp,568],[320,568],[393,252]])cases.push({file:'dist/index.html',language,width,height});cases.push({file:'dist/index.self-extract.html',language:'en',width:360,height:640},{file:cfg.slug+'.html',language:'ja',width:1360,height:900});
for(const {file,language,width,height}of cases){const context=await browser.newContext({viewport:{width,height},locale:language,reducedMotion:'reduce'}),page=await context.newPage(),errors=[],requests=[],label=`${file} ${language} ${width}x${height}`;
page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
try{await page.goto(pathToFileURL(path.resolve(file)).href);await page.locator('#helpButton').waitFor();
await page.waitForFunction(()=>/^\d+\.\d+\.\d+$/.test(document.querySelector('#buildVersion').textContent));
if(await page.locator('html').getAttribute('lang')!==language)await page.locator('#languageButton').click();
assert.equal((await page.locator('[data-i18n="localBadge"]').textContent()).trim(),language==='ja'?'完全ローカル処理':'Fully local processing');assert.equal(await page.locator('.local-badge').isVisible(),page.viewportSize().width > 820 && (width>cfg.bp),label+': phone local badge visibility');if(await page.locator('.local-badge').isVisible())await bounds(page.locator('.local-badge'),width,height,label,false);if(await page.locator('.local-badge').isVisible()){const text=await page.locator('.local-badge').evaluate(e=>{const r=document.createRange();r.selectNodeContents(e);const b=r.getBoundingClientRect();return{left:b.left,right:b.right,scroll:e.scrollWidth,client:e.clientWidth};});assert.ok(text.left>=-1&&text.right<=width+1&&text.scroll<=text.client+1,label+': actual privacy badge text '+JSON.stringify(text));}
assert.equal(await page.locator('body > footer').isVisible(),page.viewportSize().width > 820,label+': informational footer');
assert.ok(await page.locator('.page-intro').isVisible(),label+': hero should be visible before loading audio');

if(file==='dist/index.html'&&[320,393,601,1360].includes(width)){const samples=1600,wav=Buffer.alloc(44+samples*2);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);for(let i=0;i<samples;i++)wav.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*440/16000)*1000),44+i*2);await page.locator('#fileInput').setInputFiles({name:'recording-2026-11-17T11-06-51-849Z-a-very-long-recording-name-that-should-truncate.wav',mimeType:'audio/wav',buffer:wav});await page.waitForFunction(()=>!document.querySelector('#mobileProcessButton').disabled);}
if(file==='dist/index.html'&&[320,393,601,1360].includes(width)){
  assert.equal(await page.locator('.page-intro').isVisible(),width>cfg.bp,
    label+': hero visibility after audio has loaded');
  assert.ok(await page.locator('body').evaluate(el=>el.classList.contains('has-loaded-source')),
    label+': successful source sets loaded state');
  if(width<=cfg.bp){
    await page.setViewportSize({width:601,height});
    assert.ok(await page.locator('.page-intro').isVisible(),label+': desktop resize restores intro');
    await page.setViewportSize({width,height});
    assert.ok(await page.locator('.page-intro').isHidden(),label+': phone resize hides intro again');
  }
}
if(file==='dist/index.html'&&[320,393].includes(width)){
  for(const selector of ['#sourceSection','#sourceCard','#sourceCard .source-summary','#sourceName','#replaceButton','#sourceCard .wave-wrap','#sourceAudio','#recordAgainButton']){
    const loc=page.locator(selector);
    assert.ok(await loc.isVisible(),label+': selected audio element visible '+selector);
    const rect=await loc.boundingBox();
    assert.ok(rect.x>=-1&&rect.x+rect.width<=width+1,label+': selected audio fits viewport '+selector+' '+JSON.stringify(rect));
  }
  const card=await page.locator('#sourceCard').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
  assert.ok(card.scroll<=card.client+1,label+': source card must not overflow '+JSON.stringify(card));
  const filename=await page.locator('#sourceName').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,overflow:getComputedStyle(el).textOverflow}));
  assert.ok(filename.scroll>filename.client&&filename.overflow==='ellipsis',label+': long filename should truncate inside its card '+JSON.stringify(filename));
  assert.match(await page.locator('#sourceMeta').textContent(),language==='ja'?/モノラル/:/Mono/,label+': source channels localized');
  assert.equal(await page.locator('#appMobileBottomBar').getAttribute('aria-label'),language==='ja'?'スマホの操作':'Mobile actions');
  const originalLang=language;
  await page.locator('#languageButton').click();
  assert.match(await page.locator('#sourceMeta').textContent(),originalLang==='ja'?/Mono/:/モノラル/,label+': changing language updates loaded audio metadata');
  await page.locator('#languageButton').click();
}
if(cfg.nav){assert.equal(await page.locator(cfg.nav).isVisible(),width<=cfg.bp,label+': functional navigation');if(width<=cfg.bp)await bounds(page.locator(cfg.nav),width,height,label);}
// The phone header belongs at the top of the document, not pinned or auto-revealed.
if(file==='dist/index.html'&&[320,393,1360].includes(width)){
  const head=page.locator('.app-header');
  const mainStart=await page.locator('main').evaluate(el=>el.getBoundingClientRect().top+scrollY);
  const position=await head.evaluate(el=>getComputedStyle(el).position);
  assert.equal(position,width<=cfg.bp?'static':'sticky',label+': header positioning');
  await page.evaluate(()=>scrollTo({top:420,behavior:'instant'}));
  if(width<=cfg.bp)await page.waitForFunction(()=>scrollY>=400,null,{timeout:5000});
  const scrolledBox=await head.boundingBox();
  if(width<=cfg.bp){
    assert.ok(scrolledBox.y+scrolledBox.height<=1,label+': header scrolls out with document '+JSON.stringify(scrolledBox));
    assert.ok(await page.locator(cfg.nav).isVisible(),label+': fixed phone actions remain visible');
    await page.evaluate(()=>scrollTo({top:260,behavior:'instant'}));
    await page.waitForFunction(()=>Math.abs(scrollY-260)<=1,null,{timeout:5000});
    const upBox=await head.boundingBox();
    assert.ok(upBox.y+upBox.height<=1,label+': partial upward scroll does not bring back header '+JSON.stringify(upBox));
  }else{
    assert.ok(scrolledBox.y>=-1&&scrolledBox.y<=2,label+': desktop header remains sticky '+JSON.stringify(scrolledBox));
  }
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await page.waitForFunction(()=>scrollY<=1,null,{timeout:5000});
  const topBox=await head.boundingBox();
  assert.ok(topBox.y>=-1&&topBox.y<2,label+': header appears at top '+JSON.stringify(topBox));
  const mainEnd=await page.locator('main').evaluate(el=>el.getBoundingClientRect().top+scrollY);
  assert.ok(Math.abs(mainStart-mainEnd)<=1,label+': normal document flow remains unchanged');
}
for(const w of [821,820,cfg.bp+1,cfg.bp,width]){await page.setViewportSize({width:w,height});assert.equal(await page.locator('body > footer').isVisible(),page.viewportSize().width > 820,label+': footer resize');}
await page.evaluate(()=>scrollTo({left:0,top:0,behavior:'instant'}));await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+': page width');if(cfg.nav&&width<=cfg.bp)await bounds(page.locator(cfg.nav),width,height,label);
await page.locator('#helpButton').click();const body=page.locator('#helpDialog .dialog-body'),scroll=page.locator('#helpDialog .dialog-body');const final=page.locator('#helpDialog #buildVersion');assert.equal(await page.locator('#buildVersion').count(),1);assert.equal(await page.locator('main #buildVersion').count(),0);const details=page.locator('#helpDialog [data-bk-about]');await details.locator(':scope > summary').focus();await page.keyboard.press('Enter');assert.ok(await details.evaluate(e=>e.open));assert.equal(await page.locator('#helpDialog').isVisible(),true);await scroll.evaluate(e=>{e.scrollTop=e.scrollHeight;});await body.locator('[data-bk-copy]').scrollIntoViewIfNeeded();const last=await body.locator('[data-bk-about] [data-bk-copy] [data-bk-'+language+']').evaluate(el=>{const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node,last;while(node=walker.nextNode())if(node.textContent.trim())last=node;const range=document.createRange();range.setStart(last,last.textContent.trimEnd().length-1);range.setEnd(last,last.textContent.trimEnd().length);const r=range.getBoundingClientRect();let top=0,bottom=innerHeight;for(let p=el.parentElement;p;p=p.parentElement)if(/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)){const b=p.getBoundingClientRect();top=Math.max(top,b.top);bottom=Math.min(bottom,b.bottom);}return{top:r.top,bottom:r.bottom,clipTop:top,clipBottom:bottom};});assert.ok(last.top>=last.clipTop-1&&last.bottom<=last.clipBottom+1,label+': Help end '+JSON.stringify(last));assert.ok(await body.evaluate(e=>e.scrollWidth<=e.clientWidth+1),label+': Help width');await bounds(page.locator('#helpDialog .dialog-header'),width,height,label);await bounds(page.locator('#helpDialog .dialog-header h2'),width,height,label);await bounds(page.locator('#closeHelpButton'),width,height,label);
if(file==='dist/index.html'&&[1360,320].includes(width)){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.screenshot({path:path.join(evidence,`${language}-${width}.png`)});}
const box=await page.locator('#helpDialog').boundingBox(),point=[[1,1],[width-1,1],[1,height-1],[width-1,height-1]].find(([x,y])=>x<box.x||x>box.x+box.width||y<box.y||y>box.y+box.height);assert.ok(point,label+': genuine backdrop');const originalScroll=await page.evaluate(()=>({y:scrollY,max:Math.max(0,document.documentElement.scrollHeight-innerHeight)}));const y=originalScroll.y;await page.mouse.move(...point);await page.mouse.wheel(0,400);
// Wheel dispatch can finish before the compositor applies the scroll.
const expectedScroll=Math.min(y+400,originalScroll.max);
await page.waitForFunction(expected=>Math.abs(scrollY-expected)<=1,expectedScroll,{timeout:5000});
const after=await page.evaluate(()=>scrollY);assert.ok(Math.abs(after-expectedScroll)<=1,label+': preserve existing unlocked backdrop scroll '+JSON.stringify({after,...originalScroll}));
await page.keyboard.press('Escape');assert.equal(await page.locator('#helpDialog').isVisible(),false);await page.locator('#languageButton').click();await page.locator('#languageButton').click();for(const id of ["buildVersion", "dependencyCount"]){assert.equal(await page.locator('#'+id).count(),1);assert.ok((await page.locator('#'+id).textContent()).trim());assert.notEqual((await page.locator('#'+id).textContent()).trim(),'—');}assert.equal(await page.locator('#buildVersion').count(),1);await page.locator('#helpButton').click();await page.locator('#closeHelpButton').click();assert.equal(await page.locator('#helpDialog').isVisible(),false);
assert.deepEqual(errors,[],label+': console errors');assert.deepEqual(requests,[],label+': runtime requests');console.log('PASS '+label);
}catch(e){await page.screenshot({path:path.join(evidence,'failure.png')}).catch(()=>{});throw new Error(label+': '+e.message,{cause:e});}finally{await context.close();}}
}finally{await browser.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
