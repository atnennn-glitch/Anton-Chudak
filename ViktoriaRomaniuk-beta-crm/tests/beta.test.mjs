import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as beta from '../public/beta-data.js';
import * as matching from '../public/contact-matching.js';

test('Beta starts empty and never reads the previous CRM storage', () => {
  const keys=[];
  const state=beta.readBeta({getItem(key){keys.push(key); return null;}});
  assert.deepEqual(keys,[beta.STORAGE_KEY]);
  assert.equal(state.contacts.length+state.workspace.deals.length+state.workspace.payments.length,0);
  assert.equal(state.miniGroups.flatMap(row=>row.purchases).length,0);
  assert.equal(state.funnelMonths.length,0);
  assert.equal(state.workspace.webhook,false);
  assert.deepEqual(beta.readBeta({getItem(){return 'broken JSON';}}),beta.emptyBeta());
});

test('Transitions preserve first touch and separate timestamped sources', () => {
  const state=beta.emptyBeta();
  beta.FUNNELS.forEach((funnel,i)=>beta.applyBetaEvent(state,{name:'Демо-клієнт',funnel,event:'entry',at:`2026-12-15T10:0${i}:00Z`}));
  const [contact]=state.contacts;
  assert.equal(state.contacts.length,1);
  assert.equal(contact.first_funnel,'m_1');
  assert.equal(contact.first_funnel_at,'2026-12-15T10:00:00.000Z');
  assert.deepEqual(contact.journal.filter(row=>row.key!=='bot_started').map(row=>row.source),beta.FUNNEL_CODES);
  assert.equal(contact.journal.filter(row=>row.key==='bot_started').length,1);
});

test('Purchases and linked payments use only demo data, with no side effects on invalid events', () => {
  const state=beta.emptyBeta();
  const before=JSON.stringify(state);
  assert.throws(()=>beta.applyBetaEvent(state,{name:'Test',funnel:'Автовеб 1',event:'purchase',amount:100}));
  assert.equal(JSON.stringify(state),before);
  beta.applyBetaEvent(state,{name:'Демо-клієнт',funnel:'Мінікурс 2',event:'purchase',amount:100});
  assert.equal(state.miniGroups[1].purchases[0].amount,10000);
  beta.applyBetaEvent(state,{name:'Демо-клієнт',funnel:'Автовеб 2',event:'booking',pipeline:'managers'});
  beta.applyBetaEvent(state,{name:'Демо-клієнт',funnel:'Автовеб 2',event:'payment',pipeline:'managers',amount:200});
  assert.equal(state.workspace.deals.length,1);
  assert.equal(state.workspace.deals[0].stage,'won');
  assert.equal(state.workspace.deals[0].price,20000);
  assert.equal(state.workspace.payments[0].deal_id,state.workspace.deals[0].id);
  assert.equal(state.workspace.payments[0].amount,20000);
});

async function crmEngine(initialState=beta.emptyBeta()) {
  const nodes=new Map();
  const node=id=>nodes.get(id)||nodes.set(id,{innerHTML:'',textContent:'',dataset:{},open:false,
    addEventListener(){},querySelector(){return null;},querySelectorAll(){return [];},
    setAttribute(){},showModal(){this.open=true;},close(){this.open=false;},contains(){return false;},
  }).get(id);
  const document={
    getElementById(id){return id==='result-count'?null:node(id);},
    addEventListener(){}, querySelector(){return null;},querySelectorAll(){return [];},
    body:{classList:{add(){},remove(){}}},
  };
  const stored=new Map([[beta.STORAGE_KEY,JSON.stringify(initialState)]]);
  const localStorage={getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value)};
  const dependencies={...beta,...matching,document,localStorage,
    location:{hash:'',protocol:'https:',hostname:'demo.invalid',origin:'https://demo.invalid'},
    window:{addEventListener(){},scrollTo(){}},
    fetch(){throw new Error('Network request from disconnected beta');},
  };
  const source=(await readFile(new URL('../public/app.js',import.meta.url),'utf8')).replace(/^import .+;\n/gm,'');
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  return new AsyncFunction(...Object.keys(dependencies),source+`
    return {
      routes:Object.keys(navNames),
      renderPage(route,course){page=route;if(course)funnelCourse=course;render();return content.innerHTML;},
      daily(course){funnelCourse=course;rebuildIndex();return [...funnelDailyRows().values()];},
      add(payload){betaState={...betaState,workspace,contacts:smartContacts,miniGroups};applyBetaEvent(betaState,payload);workspace=betaState.workspace;smartContacts=betaState.contacts;miniGroups=betaState.miniGroups;rebuildIndex();},
      store(type,payload){return storeRecord(type,payload,false);},
      stats(){rebuildIndex();return statsFor(month);},
      profile(){buyerProfile(smartContacts[0]);return dialog.innerHTML;},
      snapshot(){return {workspace,smartContacts,miniGroups};},
      persist:persistBeta,
      restored(){return readBeta(localStorage);},
    };`)(...Object.values(dependencies));
}

test('Every section and all six funnel reports render with zero data on a production host',async()=>{
  const engine=await crmEngine();
  assert.equal(engine.routes.length,18);
  for(const route of engine.routes){
    const html=engine.renderPage(route);
    assert.match(html,/<h1>/,route);
    assert.doesNotMatch(html,/Venher|Олі|Оля|Таблиця недоступна|Завантажуємо|undefined|NaN/,route);
  }
  for(const funnel of beta.FUNNELS){
    const html=engine.renderPage('analytics',funnel);
    assert.match(html,/funnel-fact/);
    assert.ok(engine.daily(funnel).every(row=>Object.values(row).filter(value=>typeof value==='number').every(value=>value===0)));
  }
});

test('Engine counts unique contacts per day and event source across all six funnels',async()=>{
  const engine=await crmEngine();
  for(const funnel of beta.FUNNELS){
    for(const event of ['entry','signup','click','visit','signup','visit']) engine.add({name:'Демо-клієнт',funnel,event});
    const totals=Object.assign({},...engine.daily(funnel).filter(row=>row.botEntries));
    assert.equal(totals.botEntries,1,funnel+' bot entry');
    assert.equal(totals.soloSignups,1,funnel+' registration dedup');
    assert.equal(totals.soloAttendees,1,funnel+' attendance dedup');
    assert.equal(totals.soloJoinClicks,1,funnel+' click');
  }
  assert.equal(engine.snapshot().smartContacts.length,1);
  assert.equal(engine.snapshot().smartContacts[0].first_funnel,'m_1');
  const profile=engine.profile();
  assert.match(profile,/Smart Sender · події/);
  for(const funnel of beta.FUNNELS)assert.ok(profile.includes(funnel));
  engine.add({name:'Другий демо-клієнт',funnel:'Автовеб 2',event:'signup',pipeline:'managers'});
  engine.add({name:'Другий демо-клієнт',funnel:'Автовеб 2',event:'visit',pipeline:'managers'});
  const totals=Object.assign({},...engine.daily('Автовеб 2').filter(row=>row.botEntries));
  assert.equal(totals.botEntries,2);
  assert.equal(totals.managerSignups,1);
  assert.equal(totals.managerAttendees,1);
});

test('Purchase, booking, payment and local save render consistently across CRM sections',async()=>{
  const engine=await crmEngine();
  engine.add({name:'Демо-клієнт',funnel:'Мінікурс 1',event:'purchase',amount:100});
  engine.add({name:'Демо-клієнт',funnel:'Автовеб 2',event:'booking',pipeline:'managers'});
  engine.add({name:'Демо-клієнт',funnel:'Автовеб 2',event:'payment',pipeline:'managers',amount:1000});
  for(const route of engine.routes)assert.doesNotMatch(engine.renderPage(route),/undefined|NaN/,route);
  assert.equal(engine.stats().bookings,1);
  assert.equal(engine.stats().sales,1);
  assert.equal(engine.stats().revenue,100000);
  assert.match(engine.renderPage('mini'),/Демо-клієнт/);
  assert.match(engine.renderPage('managers'),/Демо-клієнт/);
  assert.match(engine.renderPage('sales'),/Демо-клієнт/);
  assert.match(engine.renderPage('payments'),/Демо-клієнт/);
  engine.persist();
  const restored=engine.restored();
  assert.equal(restored.workspace.payments.length,1);
  assert.equal(restored.contacts[0].first_funnel,'m_1');
  const reload=await crmEngine(restored);
  assert.equal(reload.stats().revenue,100000);
  assert.equal(reload.snapshot().miniGroups[0].purchases.length,1);
});

test('Static bundle contains no live integration fetches or previous project identifiers',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/connect-src 'none'/);
  for(const file of ['app.js','beta-data.js','index.html']){
    const source=await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    assert.doesNotMatch(source,/\bfetch\s*\(|Venher|venher|olia-|docs\.google|sheets\.google|neon\.tech|api\.smartsender|Олі|Оля/);
  }
});
