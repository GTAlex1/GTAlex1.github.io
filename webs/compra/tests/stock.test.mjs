import test from 'node:test';
import assert from 'node:assert/strict';
import {empty, shopping, cook, receive, importLegacy, parseState, compatibleUnits, convertQty, amount, recipeAmount} from '../stock.js';
import {addStarter,recipes,preparationFor} from '../recipes.js';
let next=0;
const uid=()=> 'i-'+(++next);
const setup=()=>{const s=empty();addStarter(s,recipes[0],uid);return s;};
const find=(s,n)=>s.items.find(i=>i.name===n);
test('rests stock once from total and rounds only missing amount to packs',()=>{
    const s=setup(), garlic=find(s,'Ajo'), rice=find(s,'Arroz cocido para microondas');
    garlic.stock=1;garlic.pack=12;garlic.packLabel='paquete';
    rice.stock=668;
    s.plan.yakimeshi=2;
    const rows=shopping(s);
    assert.equal(rows.some(r=>r.item===rice),false);
    const row=rows.find(r=>r.item===garlic);
    assert.equal(row.missing,1);assert.equal(row.count,1);assert.equal(row.buy,12);
    receive(s,new Map([[garlic.id,12]]));
    assert.equal(garlic.stock,13);assert.equal(shopping(s).some(r=>r.item===garlic),false);
    assert.throws(()=>receive(s,new Map([[garlic.id,12]])),/cambiado/);
});
test('deducts exactly one recipe, clears one planned batch, never goes negative',()=>{
    const s=setup();
    s.plan.yakimeshi=2;
    const garlic=find(s,'Ajo'); garlic.stock=12;
    const before=JSON.stringify(s);
    assert.throws(()=>cook(s,'yakimeshi'),/Falta/);assert.equal(JSON.stringify(s),before);
    for(const l of s.recipes[0].lines) if(l.id!==garlic.id)s.items.find(i=>i.id===l.id).stock=2*l.q;
    cook(s,'yakimeshi');
    assert.equal(garlic.stock,11);assert.equal(s.plan.yakimeshi,1);
    cook(s,'yakimeshi');
    assert.equal(garlic.stock,10);assert.equal(s.plan.yakimeshi,undefined);
});
test('manual buy is additive and disappears only when marked as received',()=>{
    const s=setup(), garlic=find(s,'Ajo');
    garlic.stock=4;garlic.pack=12;s.plan.yakimeshi=1;s.manual[garlic.id]=3;
    const rows=shopping(s); assert.equal(rows.find(r=>r.item===garlic).missing,3);
    receive(s,new Map([[garlic.id,12]]));
    assert.equal(garlic.stock,16);assert.equal(s.manual[garlic.id],undefined);
});
test('cloud import preserves legacy meal with unknown amounts and dedupes next import',()=>{
    const s=setup();
    const arr=[{id:'m1',category:'old',name:'Mi plato',ingredients:[{n:'Ajo',t:0}]}];
    assert.equal(importLegacy(s,arr,[{id:'old',name:'Cena'}],uid),1);
    assert.equal(importLegacy(s,arr,[],uid),0);
    const r=s.recipes.at(-1),garlic=find(s,'Ajo');
    assert.equal(r.category,'Cena');assert.equal(r.lines[0].id,garlic.id);
    s.plan[r.id]=1;assert.equal(shopping(s)[0].buy,0);
    assert.throws(()=>cook(s,r.id),/Completa/);
    assert.deepEqual(parseState(JSON.stringify(s)),s);
});
test('backup rejects unsafe numbers, duplicate products and untrusted object keys',()=>{
    const s=setup();
    s.items[0].stock=-1;assert.throws(()=>parseState(JSON.stringify(s)));
    const copy=setup();
    copy.recipes[0].id='__proto__';assert.throws(()=>parseState(JSON.stringify(copy)));
    const dupe=setup();dupe.items.push({...dupe.items[0],id:uid()});
    assert.throws(()=>parseState(JSON.stringify(dupe)));
});
test('starter avoids silently mixing units with existing ingredients',()=>{
    const s=empty();
    s.items.push({id:uid(),name:'Ajo',t:0,unit:'ud',stock:10,pack:0,packLabel:''});
    addStarter(s,recipes[0],uid);
    const garlic=find(s,'Ajo');assert.equal(garlic.stock,10);
    assert.deepEqual(s.recipes[0].lines.find(l=>l.id===garlic.id),{id:garlic.id,q:0,estimated:true});
});

test('groups compatible measures without guessing density or the size of pieces',()=>{
    assert.equal(convertQty(1.5,'cucharada','ml'),22.5);
    assert.equal(convertQty(2,'cucharadita','ml'),10);
    assert.equal(convertQty(.5,'taza','ml'),125);
    assert.equal(convertQty(.25,'kg','g'),250);
    assert.equal(convertQty(2,'cucharada','g'),null);
    assert.equal(convertQty(2,'loncha','g'),null);
    assert.deepEqual(compatibleUnits('pizca'),['pizca']);
    assert.equal(amount(.5,{unit:'loncha'}),'0,5 lonchas');
});
test('retains the recipe measure while aggregating, shopping and cooking in the pantry unit',()=>{
    const s=empty();
    s.items.push({id:'salsa',name:'Salsa',t:0,unit:'ml',stock:20,pack:100,packLabel:'bote'});
    const line={id:'salsa',q:22.5,estimated:false,measure:{unit:'cucharada',q:1.5}};
    const r={id:'test',name:'Plato',category:'',steps:'',lines:[line]};
    s.recipes.push(r);s.plan.test=2;
    assert.deepEqual(parseState(JSON.stringify(s)),s);
    assert.equal(recipeAmount(r,s.items[0],45,2),'3 cucharadas');
    assert.equal(shopping(s)[0].missing,25);
    receive(s,new Map([['salsa',100]]));
    cook(s,'test');
    assert.equal(s.items[0].stock,97.5);
    line.measure.q=3;
    assert.throws(()=>parseState(JSON.stringify(s)),/Copia no válida/);
});
test('new informal and packaging units remain valid alongside old backups',()=>{
    const s=setup();
    s.items.push({id:'pan',name:'Pan',t:0,unit:'rebanada',stock:2,pack:12,packLabel:'paquete'});
    s.items.push({id:'sal',name:'Sal',t:0,unit:'pizca',stock:10,pack:0,packLabel:''});
    assert.deepEqual(parseState(JSON.stringify(s)),s);
    assert.equal(amount(2,s.items.at(-2)),'2 rebanadas');
});

test('formats only the matching original starter preparation and preserves edited text',()=>{
    const old='Reparte el jamón y la mozzarella en una mitad de cada tortilla. Dobla y dora en la sartén unos 2 minutos por lado hasta que se funda el queso. Puedes omitir el jamón si editas los ingredientes. Cantidades orientativas.';
    assert.match(preparationFor({id:'quesadillas',steps:old}),/^#### Paso a paso\n\n1\. \*\*Rellena/);
    const personal='Mi versión: primero tostar la tortilla.';
    assert.equal(preparationFor({id:'quesadillas',steps:personal}),personal);
    assert.equal(preparationFor({id:'receta-personal',steps:old}),old);
    assert.ok(recipes.every(r=>r.steps.includes('1. **')));
});

test('plans, buys and cooks half a batch without changing the saved recipe',()=>{
    const s=empty();
    s.items.push({id:'pollo',name:'Pollo',t:1,unit:'g',stock:60,pack:200,packLabel:'bandeja'});
    s.recipes.push({id:'cena',name:'Cena',category:'',steps:'',lines:[{id:'pollo',q:200,estimated:false}]});
    s.plan.cena=.5;
    assert.deepEqual(parseState(JSON.stringify(s)),s);
    assert.deepEqual(shopping(s).map(r=>[r.need,r.missing,r.buy]),[[100,40,200]]);
    const before=JSON.stringify(s);
    assert.throws(()=>cook(s,'cena',.5),/Falta/);
    assert.throws(()=>cook(s,'cena',.25),/Elige media tanda/);
    assert.equal(JSON.stringify(s),before);
    receive(s,new Map([['pollo',200]]));
    cook(s,'cena',.5);
    assert.equal(s.items[0].stock,160);
    assert.equal(s.plan.cena,undefined);
    assert.equal(s.recipes[0].lines[0].q,200);
    s.plan.cena=1.5;
    cook(s,'cena',.5);
    assert.equal(s.plan.cena,1);
    s.plan.cena=.75;assert.throws(()=>parseState(JSON.stringify(s)),/Copia no válida/);
});
