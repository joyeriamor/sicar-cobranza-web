const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../remote.js'), 'utf8');
const state = {
  groups:[], advisors:[], sales:[], collections:[], payments:[], commissions:[],
  differences:[], recoveries:[], enrollments:[], overdue:[], closings:[],
  expenses:[], audit:[], absences:[], assignments:[], bonusPlans:{}, ticketsEnabled:false
};
const paged = ['sales','collections','payments','commissions','differences','recoveries',
  'enrollments','overdue','closings','expenses','audit'];
const initialBlocks = Object.fromEntries(Object.entries(state).map(([key,value]) =>
  [paged.includes(key) ? key+':empty' : key, ['initial-'+key,value]]));

function setup(rpc) {
  const browser = vm.createContext({
    window:{}, AmorWorkflow:{normalize:value=>value}, ledger:state, location:{hash:''},
    payments:[], activeGroupId:null, query:'', routeFilter:'', statusFilter:'',
    collectionFrom:'', collectionTo:'', collectionRouteFilter:'', collectionGroupFilter:'', collectionPage:1, cutGroup:null, activeSale:null, activeOperation:null,
    correctingOperation:false,
    resetWorkspace(){}, syncCatalogs(){}, render(){}, workGroup(){}, workAdvisorId:null,
    resetCommissionView(){}, document:{getElementById(){}},
    crypto:{randomUUID:()=> 'operation-id'}
  });
  vm.runInContext(source,browser);
  return {browser, remote:browser.window.AmorRemote, api:{rpc}};
}

test('oculta la marca del proveedor en errores técnicos y mantiene el mensaje de validación',async()=>{
 let message='Supabase connection error';
 const {remote,api}=setup(name=>name==='sicar_estado_incremental'
  ?{data:{blocks:initialBlocks,removed:[]}}:{error:{code:'22023',message}});
 await remote.activate(api,'admin',()=>true);
 await assert.rejects(remote.command('group.create',{}),/No se pudo completar la operación/);
 message='Selecciona un asesor.';
 await assert.rejects(remote.command('group.create',{}),/Selecciona un asesor/);
});

test('sincroniza bloques nuevos y borrados después de guardar y limpia las firmas al salir',async () => {
  const full = {...initialBlocks,
    'sales:1':['second',[{id:33,fecha:'2026-09-07'}]],
    'sales:0':['first',[{id:1,fecha:'2026-12-01'},{id:2,fecha:'2026-12-01'}]]
  };
  delete full['sales:empty'];
  const calls = [];
  const replies = [
    {blocks:full,removed:[]}, {id:1},
    {blocks:{'sales:0':['first-changed',[{id:3,fecha:'2026-12-02'}]]},removed:['sales:1']},
    {blocks:{},removed:[]}, {blocks:initialBlocks,removed:[]}
  ];
  const {browser,remote,api} = setup((name,args) => {
    calls.push([name,args]);
    return {data:replies.shift()};
  });
  const ids = () => Array.from(browser.ledger.sales,row => row.id);
  await remote.activate(api,'admin',()=>true);
  assert.deepEqual(ids(),[2,1,33]);
  assert.deepEqual(await remote.command('sale.import',{}),{id:1});
  assert.deepEqual(ids(),[3]);
  assert.deepEqual(calls.map(([name])=>name),['sicar_estado_incremental','sicar_ejecutar','sicar_estado_incremental']);
  assert.equal(calls[2][1].conocidos['sales:1'],'second');
  const ledger = browser.ledger;
  await remote.refresh();
  assert.equal(browser.ledger,ledger);
  assert.equal(calls[3][1].conocidos['sales:1'],undefined);
  remote.leave();
  await remote.activate(api,'usuario',()=>true);
  assert.deepEqual(Object.keys(calls[4][1].conocidos),[]);
  assert.deepEqual(ids(),[]);
});

test('conserva la carga completa mientras la conexión no tenga la función nueva',async () => {
  const calls = [];
  const {remote,api} = setup(name => {
    calls.push(name);
    return name==='sicar_estado_incremental' ? {error:{code:'PGRST202'}} : {data:state};
  });
  await remote.activate(api,'usuario',()=>true);
  await remote.refresh();
  assert.deepEqual(calls,['sicar_estado_incremental','sicar_estado','sicar_estado']);
});

test('consulta la bitácora por acción, fechas y grupo, incluye nombre del autor y conserva paginación',async()=>{
 const {remote,api}=setup(()=>({data:{blocks:initialBlocks,removed:[]}}));
 await remote.activate(api,'admin',()=>true);
 const calls=[];
 const record={id:3,fecha:'2026-12-09T18:50:00Z',accion:'group.close',id_grupo:5,id_usuario:'actor-id',
  antes:null,despues:{importe_corte:5000},autor:{nombre:'Ana Pérez',usuario:'ana'}};
 const builder={
  select(...args){calls.push(['select',...args]);return this},
  eq(...args){calls.push(['eq',...args]);return this},
  gte(...args){calls.push(['gte',...args]);return this},
  lt(...args){calls.push(['lt',...args]);return this},
  order(...args){calls.push(['order',...args]);return this},
  range(...args){calls.push(['range',...args]);return Promise.resolve({data:[record],count:120})}
 };
 api.from=table=>{assert.equal(table,'auditoria');return builder;};
 const result=await remote.auditPage({group:'5',action:'group.close',from:'2026-12-01',to:'2026-12-09',offset:100});
 assert.equal(result.count,120);
 assert.equal(result.entries[0].actorName,'Ana Pérez');
 assert.equal(result.entries[0].actorUsername,'ana');
 assert.match(calls[0][1],/autor:perfiles!auditoria_id_usuario_fkey/);
 assert.ok(calls.some(c=>c.join('|')==='eq|accion|group.close'));
 assert.ok(calls.some(c=>c.join('|')==='eq|id_grupo|5'));
 assert.ok(calls.some(c=>c.join('|')==='range|100|199'));
 assert.ok(calls.some(c=>c.join('|')==='lt|fecha|2026-12-10T06:00:00.000Z'));
});

test('la comisión de corte es consultable por ambos roles, sin abrir la consulta administrativa',async()=>{
 const data={consigna:597.15,especial:105.95,total:703.10};
 const calls=[];
 const {remote,api}=setup((name,args)=>{
  calls.push([name,args]);
  return name==='sicar_estado_incremental'?{data:{blocks:initialBlocks,removed:[]}}:{data};
 });
 await remote.activate(api,'usuario',()=>true);
 const result=await remote.cutAdvisorCommission(2);
 assert.equal(result.total,703.10);
 assert.deepEqual(Object.keys(result),['consigna','especial','total']);
 assert.equal(calls.at(-1)[0],'sicar_comision_asesor_corte');
 assert.equal(calls.at(-1)[1].grupo,2);
 await assert.rejects(remote.advisorCommission(2),/administrador/);
 await remote.activate(api,'admin',()=>true);
 assert.equal((await remote.cutAdvisorCommission(2)).total,703.10);
});
