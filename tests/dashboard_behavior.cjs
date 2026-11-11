// Execute the actual inline dashboard script with an offline DOM/canvas adapter.
// No server, browser navigation, network, or package installation is required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('web/dashboard.html', 'utf8');
const elements = new Map();
class Element {
  constructor(content = '') { this.innerHTML = content; this.style = {}; this.className = ''; this.classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) }; this.classes = new Set(); this.wrapper = {style:{}}; }
  get textContent() { return this.innerHTML.replace(/<[^>]*>/g, ''); }
  set textContent(value) { this.innerHTML = String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  closest() { return this.wrapper; }
  addEventListener() {}
  appendChild() {}
  getBoundingClientRect() { return {width:600,height:220}; }
  getContext() { return new Proxy({}, {get: (_, key) => key === 'createLinearGradient' ? () => ({addColorStop(){}}) : key === 'measureText' ? () => ({width:20}) : () => {}}); }
}
const stack = [];
const markup = html.split('<script>')[0];
for (const token of markup.matchAll(/<!--[\s\S]*?-->|<\/?([a-zA-Z][\w-]*)\b[^>]*>/g)) {
  if (!token[1]) continue;
  const tag = token[1].toLowerCase();
  if (token[0].startsWith('</')) {
    const entry = stack.pop();
    assert(entry && entry.tag === tag, `Unbalanced HTML: ${token[0]}`);
    if (entry.id) elements.set(entry.id, new Element(markup.slice(entry.start, token.index)));
  } else {
    const id = token[0].match(/\bid="([^"]+)"/);
    if (/\/>$/.test(token[0]) || ['meta','input','br','hr','img','link'].includes(tag)) continue;
    stack.push({tag, id:id && id[1], start:token.index+token[0].length});
  }
}
assert.deepEqual(stack.map(entry => entry.tag), ['html', 'body'], 'Only document wrappers remain open before script');
elements.set('btn-num', new Element());
const get = id => { assert(elements.has(id), `Unknown DOM id ${id}`); return elements.get(id); };
let fetchImpl = () => new Promise(() => {});
let timer;
const context = vm.createContext({ document: {getElementById:get, querySelectorAll:()=>[], querySelector:()=>null, addEventListener(){}, body:{}, documentElement:{}}, window:{devicePixelRatio:1,addEventListener(){}}, getComputedStyle:()=>({fontFamily:'sans',getPropertyValue:()=> 'mono'}), localStorage:{getItem(){throw Error('blocked');},setItem(){}}, fetch:(...args)=>fetchImpl(...args), AbortController, setInterval(){}, setTimeout(fn){timer=fn;return 1;}, clearTimeout(){timer=null;}, Date, console });
vm.runInContext(html.split('<script>')[1].split('</script>')[0], context);
const run = code => vm.runInContext(code, context);
const snapshot = (requests=0) => ({today:{requests, tokens:120,tokens_uncached:100,cost:0.25,limits:{daily_tokens:0,daily_uncached:0,daily_requests:0,rpm:0,hard_multiplier:0}},total:{cost:1.5},daily:[],errors:[],missing_prices:[]});
const load = async data => {fetchImpl=async()=>({ok:true,json:async()=>data}); await run('fetchData()');};
(async()=>{
  assert.equal(get('kpi-cost').textContent, '—');
  assert.match(get('error-list').textContent,/正在加载/);
  assert.equal(run('compactMode'), false); // storage denial cannot stop initialization
  fetchImpl=async()=>{throw Error('offline');}; await run('fetchData()');
  assert.equal(get('status-text').textContent,'首次加载失败');
  assert.equal(get('kpi-cost').textContent,'—');
  assert.match(get('error-list').textContent,/未知/);
  await load(snapshot());
  assert.match(get('status-text').textContent,/暂无调用/);
  assert.match(get('kpi-reqs-sub').textContent,/成功率: —/);
  assert.doesNotMatch(get('error-list').textContent,/运行顺畅/);
  for (const key of ['tokens','uncached','reqs']) {
    assert.match(get('stat-'+key).textContent,/未启用/);
    assert.doesNotMatch(get('stat-'+key).innerHTML,/ls-over/);
    assert.equal(get('bar-'+key).style.width,'0%');
    assert.notEqual(get('bar-'+key).style.color,'var(--rose)');
  }
  assert.match(get('limit-rpm-tag').textContent,/限流: 未启用 · 硬限额: 未启用/);
  assert.equal(get('stat-cost').wrapper.style.display,'none');
  const data=snapshot(10); data.today.fail=2; data.today.limits={daily_tokens:50,daily_uncached:50,daily_requests:5,daily_cost:0.1,rpm:30,hard_multiplier:3};
  data.missing_prices=['old-model','<img src=x onerror="boom">'];
  data.today.by_model={'<img src=x onerror="boom">':10};
  data.errors=[{model:'<svg onload="boom">',err:'" <img>',date:'<b>',ts:'<i>'}];
  await load(data);
  assert.equal(get('kpi-reqs-sub').textContent,'失败: 2 次 · 成功率: 80.0%');
  for (const key of ['tokens','uncached','reqs','cost']) {assert.match(get('stat-'+key).innerHTML,/ls-over/);assert.equal(get('bar-'+key).style.color,'var(--rose)');}
  assert.equal(get('price-warning').style.display,'block');
  assert.match(get('price-warning').textContent,/近7日.*金额不完整.*old-model/);
  assert.doesNotMatch(get('price-warning').innerHTML,/<img/);
  assert.doesNotMatch(get('model-list').innerHTML,/<img/);
  assert.doesNotMatch(get('error-list').innerHTML,/<svg onload/);
  const savedCache=run('rawData');
  const savedWarning=get('price-warning').textContent;
  const savedCost=get('kpi-cost').textContent;
  const malformed = [
    {...snapshot(3), today:{...snapshot(3).today,cost:999}, errors:[null]},
    {...snapshot(3), daily:[null]},
    {...snapshot(3), errors:'bad'},
    {...snapshot(3), today:'bad'},
    {...snapshot(3), missing_prices:[{}]},
  ];
  for (const bad of malformed) {
    await load(bad);
    assert.equal(get('kpi-cost').textContent,savedCost);
    assert.equal(get('price-warning').textContent,savedWarning);
    assert.equal(run('rawData'),savedCache);
    run('toggleCompact()');
    assert.match(get('status-text').textContent,/旧数据/);
  }
  const cost=get('kpi-cost').textContent;
  fetchImpl=async()=>{throw Error('refresh offline');}; await run('fetchData({auto:true})');
  assert.equal(get('kpi-cost').textContent,cost);
  assert.match(get('status-text').textContent,/旧数据/);
  assert.match(get('last-updated').textContent,/旧数据 · 最后成功于/);
  assert.match(get('alert-msg').textContent,/最后成功于/);
  run('toggleCompact()'); assert.match(get('status-text').textContent,/旧数据/); assert(get('alert-banner').classList.contains('show'));
  await load(snapshot(1));
  assert.equal(get('status-text').textContent,'已加载');
  assert(!get('alert-banner').classList.contains('show'));
  assert.equal(get('price-warning').style.display,'none');
  assert.equal(get('price-warning').textContent,'');
  fetchImpl=()=>new Promise(()=>{}); const pending=run('fetchData()'); timer(); await pending;
  assert.equal(run('isFetching'),false); assert.match(get('alert-msg').textContent,/超时/);
  await load(snapshot(2)); assert.equal(run('isFetching'),false); assert.equal(get('status-text').textContent,'已加载');
  console.log('Dashboard DOM behavior checks passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
