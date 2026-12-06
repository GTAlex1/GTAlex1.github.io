import test from 'node:test';
import assert from 'node:assert/strict';
import {empty, shopping, cook, receive, importLegacy, parseState} from '../stock.js';
import {addStarter,recipes} from '../recipes.js';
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
