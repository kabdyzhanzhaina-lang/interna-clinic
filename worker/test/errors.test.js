import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { recentErrors, saveError } from '../src/errors.js';

function storage(legacy = {}) {
  const store = new Map([['errs', legacy]]);
  return {
    async get(k) { return Array.isArray(k) ? new Map(k.map(n => [n, store.get(n)])) : store.get(k); },
    async put(k, v) { store.set(k, JSON.parse(v)); },
    async list({prefix, cursor = 0, limit}) {
      const all = [...store.keys()].filter(k => k.startsWith(prefix));
      const keys = all.slice(cursor, cursor + limit).map(name => ({ name }));
      return {keys, cursor: cursor + limit, list_complete: cursor + limit >= all.length};
    }
  };
}
const day = 86400000, now = 10 * day;
const noise = {kind:'js', src:'iabjs://navigation_performance_logger_android', msg:'Uncaught Error: Error invoking postMessage: Java object is gone'};
const bug = {kind:'js', msg:"Cannot read properties of null (reading 'indexOf')", src:'https://internaclinic.kz/service/ultrasound/', line:1, page:'/service/ultrasound/'};

test('24 часа без округления, выборки и старых страниц, несколько пакетов KV', async () => {
  const kv = storage();
  await saveError(kv, {...bug,page:'/old/'}, now-day);
  for (let i=0;i<102;i++) await saveError(kv, bug, now-i);
  const [e] = await recentErrors(kv,now);
  assert.equal(e.count,102);
  assert.deepEqual(e.pages,[bug.page]);
  assert.equal((await recentErrors(kv,now+day-1))[0].count,1);
  assert.deepEqual(await recentErrors(kv,now+day),[]);
});
test('фильтр только для нужного скрипта и ошибки, включая старые данные', async () => {
  const kv = storage({a:{...noise,first:1,last:now,count:20,pages:['/']}});
  assert.equal(await saveError(kv,noise,now),null);
  assert.deepEqual(await recentErrors(kv,now),[]);
  assert.ok(await saveError(kv,{...noise,src:'/site.js'},now));
  assert.ok(await saveError(kv,{...noise,msg:'other'},now));
});
test('скрипт робота поверх страницы отсеивается, похожие ошибки сайта — нет', async () => {
  const robot = {kind:'js',msg:'Uncaught TypeError: self.scp54zhe3o is not a function',src:'https://internaclinic.kz/service/endo/',line:1,col:66,page:'/service/endo/'};
  const kv = storage({a:{...robot,first:1,last:now,count:3,pages:['/']}});
  assert.equal(await saveError(kv,robot,now),null);
  assert.deepEqual(await recentErrors(kv,now),[]);
  for (const real of [{col:4600},{line:63},{src:'https://internaclinic.kz/scripts/site.js'},
    {msg:'Uncaught TypeError: self.openModal is not a function'},{msg:'Uncaught TypeError: e.target.closest is not a function'}])
    assert.ok(await saveError(storage(),{...robot,...real},now),JSON.stringify(real));
});
test('скрипт Instagram на iPhone отсеивается, остальные ошибки оттуда — нет', async () => {
  const insta = {kind:'js',msg:"TypeError: undefined is not an object (evaluating 'window.webkit.messageHandlers')",src:'https://internaclinic.kz/kids/pediatr/',line:1,col:724,page:'/kids/pediatr/',
    ua:'(iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22F76 Instagram 412.0.0.17.89 (iPhone15,3; iOS 18_5; ru_RU)'};
  const kv = storage({a:{...insta,first:1,last:now,count:3,pages:['/']}});
  assert.equal(await saveError(kv,insta,now),null);
  assert.deepEqual(await recentErrors(kv,now),[]);
  for (const real of [{msg:"TypeError: undefined is not an object (evaluating 'a.style')"},{src:'https://internaclinic.kz/scripts/site.js'},
    {ua:'(iPhone; CPU iPhone OS 18_5 like Mac OS X) Version/18.5 Mobile/15E148 Safari/604.1'}])
    assert.ok(await saveError(storage(),{...insta,...real},now),JSON.stringify(real));
  assert.ok(await saveError(storage(),{...insta,kind:'form',msg:'Заявка не отправилась'},now));
});
test('старые счётчики не суммируются целиком за несколько дней', async () => {
  const kv = storage({a:{...bug,first:1,last:now-100,count:23,pages:['/old/']}});
  await saveError(kv,bug,now);
  const [e] = await recentErrors(kv,now);
  assert.equal(e.count,2);
  assert.deepEqual(e.pages,[bug.page]);
});
test('ограничение уведомлений формы не влияет на подсчёт',async () => {
  const kv = storage(), form = {kind:'form',msg:'test'};
  assert.ok(await saveError(kv,form,now));
  assert.equal(await saveError(kv,form,now+1),null);
  assert.ok(await saveError(kv,form,now+1800000));
  assert.equal((await recentErrors(kv,now+1800000))[0].count,3);
});
test('браузер отбрасывает шум, не отправляет query и фрагменты, Worker сохраняет диагностику', async () => {
  const code = readFileSync(new URL('../../src/components/ErrorReporter.astro',import.meta.url),'utf8').split('<script is:inline>')[1].split('</script>')[0];
  const handlers={}, sent=[];
  runInNewContext(code,{ window:{SITE_API:'https://example.org'},location:{pathname:bug.page},document:{readyState:'interactive'},
    navigator:{userAgent:'test'},addEventListener:(k,f)=>handlers[k]=f,fetch:async (_,opts)=>sent.push(JSON.parse(opts.body)) });
  handlers.error({message:noise.msg,filename:noise.src});
  handlers.error({message:bug.msg,filename:bug.src+'?secret',lineno:1,colno:452,error:{stack:'TypeError\n at a (https://example.org/tag.js?secret#secret:3:42)'}});
  assert.equal(sent.length,1);
  assert.ok(!JSON.stringify(sent).includes('secret'));
  const kv=storage();
  await saveError(kv,bug,now-1);
  const e=await saveError(kv,sent[0],now);
  assert.equal(e.col,452);
  assert.equal(e.phase,'interactive');
  assert.deepEqual(e.frames,['https://example.org/tag.js:3:42']);
});
test('браузер не отправляет ошибки расширений, а ошибки сайта и ошибки без адреса отправляет', () => {
  const code = readFileSync(new URL('../../src/components/ErrorReporter.astro',import.meta.url),'utf8').split('<script is:inline>')[1].split('</script>')[0];
  const run = (type,event) => {
    const handlers={}, sent=[];
    runInNewContext(code,{ window:{SITE_API:'https://example.org'},location:{pathname:'/uslugi/station/'},document:{readyState:'complete'},
      navigator:{userAgent:'test'},addEventListener:(k,f)=>handlers[k]=f,fetch:async (_,opts)=>sent.push(JSON.parse(opts.body)) });
    handlers[type](event);
    return sent.length;
  };
  const message = "Cannot read properties of undefined (reading 'M_ID')";
  const promise = stack => run('unhandledrejection',{reason:{message,stack}});
  const ext = '\n at a (chrome-extension://abc/content.js:1:20)', site = '\n at b (https://internaclinic.kz/scripts/site.js:10:5)';
  assert.equal(promise('TypeError: '+message+ext),0);
  assert.equal(promise('a@safari-web-extension://abc/content.js:1:20'),0);
  assert.equal(promise('TypeError: '+message+site),1);
  assert.equal(promise('TypeError: '+message+ext+site),1);
  assert.equal(promise(undefined),1);
  assert.equal(run('unhandledrejection',{reason:'текст'}),1);
  assert.equal(run('error',{message,filename:'safari-web-extension://abc/content.js',lineno:1}),0);
  assert.equal(run('error',{message,filename:'https://internaclinic.kz/scripts/site.js',lineno:1}),1);
});
