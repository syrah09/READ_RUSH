import {chromium} from 'playwright';
import assert from 'node:assert/strict';

function rectanglesOverlap(a, b) {
 const epsilon = 0.5; // Ignore subpixel rounding at shared edges.
 return Math.min(a.right, b.right) - Math.max(a.left, b.left) > epsilon &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > epsilon;
}

async function readQuizLayout(page) {
 return page.evaluate(() => {
  const rect = element => {
   if (!element) return null;
   const style = getComputedStyle(element);
   const bounds = element.getBoundingClientRect();
   if (style.display === 'none' || style.visibility !== 'visible' ||
       bounds.width === 0 || bounds.height === 0) return null;
   const {left, top, right, bottom, width, height} = bounds;
   return {left, top, right, bottom, width, height};
  };
  const elements = {
   score: document.querySelector('#score-hud'),
   coins: document.querySelector('#coins-hud')?.closest('.pill'),
   stage: document.querySelector('#chapter-hud'),
   trust: document.querySelector('#trust-panel'),
   warning: document.querySelector('#incoming-warning'),
   quiz: document.querySelector('#quiz-overlay'),
   back: document.querySelector('#back-during-game'),
   flip: document.querySelector('.flip-btn')
  };
  const choices = [...document.querySelectorAll('.quiz-choice')];
  return {
   viewport: {width: innerWidth, height: innerHeight},
   bounds: Object.fromEntries(Object.entries(elements).map(([name, el]) => [name, rect(el)])),
   question: document.querySelector('#quiz-question')?.textContent,
   choices: choices.map(button => button.textContent),
   targets: choices.map(rect),
   seconds: Number(document.querySelector('#quiz-progress')?.textContent?.match(/^(\d+)s remaining/)?.[1])
  };
 });
}

// Allow CSS media queries, dynamic viewport units and the game viewport to settle.
async function resizeAndSettle(page, width, height) {
 await page.setViewportSize({width, height});
 await page.waitForFunction(({width, height}) =>
  window.matchMedia(`(width: ${width}px) and (height: ${height}px)`).matches,
  {width, height});
 await page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function assertQuizChoicesReachable(page, label) {
 const unreachable = await page.evaluate(() => {
  const panel = document.querySelector('#quiz-panel');
  const originalScroll = panel.scrollTop;
  const unreachable = [];
  try {
   for (const button of document.querySelectorAll('.quiz-choice')) {
    button.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!hit || !button.contains(hit)) unreachable.push(button.textContent);
   }
  } finally {
   panel.scrollTop = originalScroll;
  }
  return unreachable;
 });
 assert.deepEqual(unreachable, [], `${label}: every quiz choice must be reachable by scrolling`);
}

async function assertQuizLayoutAfterRotation(page) {
 const original = await readQuizLayout(page);
 assert.ok(original.bounds.quiz, 'A live quiz must be visible before resizing');
 assert.ok(original.question && original.choices.length >= 2, 'Expected an active quiz with choices');
 assert.ok(original.seconds > 0 && original.seconds <= 20, 'Quiz timer must be active');
 let previousSeconds = original.seconds;
 // Resize the same live quiz rather than restart the game at each viewport.
 for (const [width, height] of [[390,844], [568,320], [844,390], [360,420], [320,667], [390,844]]) {
  const label = `${width}x${height}`;
  await resizeAndSettle(page, width, height);
  const layout = await readQuizLayout(page);
  assert.deepEqual(layout.viewport, {width, height}, `${label}: expected viewport`);
  assert.ok(layout.bounds.quiz && layout.bounds.stage, `${label}: quiz and stage must be visible`);
  // Sy chose a left-side quiz in short landscape mode: reserve the right half for gameplay.
  if (width > height && width >= 480 && height <= 450) {
   assert.ok(layout.bounds.quiz.right <= width / 2 + 0.5,
    `${label}: landscape quiz must stay on the left half of the screen`);
  }
  assert.equal(layout.question, original.question, `${label}: question changed after resize`);
  assert.deepEqual(layout.choices, original.choices, `${label}: choices changed after resize`);
  assert.ok(layout.seconds > 0 && layout.seconds <= previousSeconds,
   `${label}: countdown expired or restarted during resize`);
  previousSeconds = layout.seconds;
  const visible = Object.entries(layout.bounds).filter(([, bounds]) => bounds !== null);
  for (const [name, bounds] of visible) {
   assert.ok(bounds.left >= -0.5 && bounds.top >= -0.5 &&
    bounds.right <= width + 0.5 && bounds.bottom <= height + 0.5,
    `${label}: ${name} extends outside the viewport`);
  }
  for (let i = 0; i < visible.length; i++) {
   for (let j = i + 1; j < visible.length; j++) {
    const [aName, a] = visible[i];
    const [bName, b] = visible[j];
    assert.ok(!rectanglesOverlap(a, b), `${label}: ${aName} overlaps ${bName}`);
   }
  }
  for (const target of layout.targets) {
   assert.ok(target && target.width >= 44 && target.height >= 44,
    `${label}: quiz choice must have a 44px touch target`);
  }
  if (height <= 450) await assertQuizChoicesReachable(page, label);
 }
}

const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const errors=[],missing=[];
 const root='http://127.0.0.1:8123';
 for (const path of ['/.env','/.git/config','/README.md','/vercel.json','/tests/security.test.mjs','/security/dependencies/package-lock.json']) {
  const response=await page.request.get(root+path);
  assert.equal(response.status(),404,path+' must not be published');
 }
 await page.addInitScript(()=>{
  window.__cspViolations=[];
  document.addEventListener('securitypolicyviolation',event=>window.__cspViolations.push(event.effectiveDirective));
 });
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400&&r.url().startsWith('http://127.0.0.1')&&!r.url().endsWith('favicon.ico'))missing.push(r.url());});
 await page.addInitScript(()=>{window.__vibrations=[];Object.defineProperty(navigator,'vibrate',{configurable:true,value:p=>{window.__vibrations.push(p);return true;}});});
 const response=await page.goto(root+'/');
 const headers=response.headers();
 assert.match(headers['content-security-policy'],/script-src 'self' 'sha256-/);
 assert.equal(headers['x-content-type-options'],'nosniff');
 assert.equal(headers['x-frame-options'],'DENY');
 assert.equal(headers['access-control-allow-origin'],'https://readrush-game.vercel.app');
 if(await page.locator('#maintenance-screen').count()){assert.match(await page.locator('h1').innerText(),/503/);assert.equal(await page.evaluate(()=>typeof window.__game),'undefined');assert.deepEqual(errors,[]);assert.deepEqual(missing,[]);console.log('Maintenance page checks passed');}else{
 await page.waitForFunction(()=>!!window.__game,{},{timeout:30000});
 assert.equal(await page.locator('#music-toggle').count(),1);
 assert.equal(await page.locator('.launch #music-toggle').count(),1);
 assert.equal(await page.locator('#vibration-setting').count(),1);
 await page.locator('#vibration-setting').evaluate(e=>{e.checked=false;e.dispatchEvent(new Event('change'));});
 assert.equal(await page.evaluate(()=>localStorage.getItem('roadrush.vibration')),'off');
 await page.locator('#vibration-setting').evaluate(e=>{e.checked=true;e.dispatchEvent(new Event('change'));});
 const rotateHint = page.locator('.rotate-hint');
 assert.equal(await rotateHint.isVisible(), true, 'Portrait menu should offer optional rotation guidance');
 assert.match(await rotateHint.innerText(), /rotate.+optional/i);
 await resizeAndSettle(page, 568, 320);
 assert.equal(await rotateHint.isVisible(), false, 'Landscape menu should not show the rotation hint');
 await resizeAndSettle(page, 390, 844);
 await page.locator('#play-btn').click();
 await page.waitForFunction(()=>window.__game.G.state==='playing');
 await page.evaluate(()=>{window.__game.CONFIG.maxSpeed=0;});
 await page.waitForTimeout(350);
 await page.evaluate(()=>{window.__game.obstacles.length=0;window.__game.G.pz-=75;});
 await page.waitForFunction(()=>!document.querySelector('#quiz-overlay').classList.contains('hidden'),{},{timeout:10000});
 await page.waitForFunction(()=>window.__vibrations.some(p=>Array.isArray(p)?p.some(x=>x>0):p>0),{},{timeout:5000});
 assert.match(await page.locator('#quiz-progress').innerText(),/(19|20)s remaining/);
 assert.equal(await page.locator('#quiz-overlay').evaluate(e=>getComputedStyle(e).zIndex),'100');
 assert.equal(await page.locator('#road-hud').evaluate(e=>getComputedStyle(e).visibility),'hidden');
 await assertQuizLayoutAfterRotation(page);
 await page.evaluate(()=>{window.__game.G.quizCorrect=9;});
 for(let i=0;i<4;i++){
  if(!await page.locator('#quiz-overlay').isVisible())break;
  const b=page.locator('.quiz-choice').nth(i);if(await b.count())await b.click();
 }
 await page.waitForFunction(()=>window.__game.G.quizCorrect===10,{},{timeout:5000});
 await page.waitForFunction(()=>document.querySelector('#challenge-hud').textContent.includes('FREE RUN'));
 assert.equal(await page.locator('#quiz-overlay').isVisible(),false);
 assert.deepEqual(errors,[]);assert.deepEqual(missing,[]);
 assert.deepEqual(await page.evaluate(()=>window.__cspViolations),[], 'Normal gameplay must not trigger CSP violations');
 await page.evaluate(()=>{
  const script=document.createElement('script');
  script.textContent='window.__readrushProbe = true';
  document.head.append(script);script.remove();
 });
 await page.waitForFunction(()=>window.__cspViolations.includes('script-src-elem'));
 assert.equal(await page.evaluate(()=>typeof window.__readrushProbe),'undefined','Unapproved inline script must be blocked');
 console.log('Security header and CSP browser checks passed.');
 console.log('Mobile browser checks passed: startup, menu, rotation guidance, quiz geometry, resize continuity, answer, Free Run, local requests.');
 }
} finally {await browser.close();}
