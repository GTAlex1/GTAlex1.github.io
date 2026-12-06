export const units = ['ud', 'diente', 'g', 'ml'];
const limit = 1e9;
export const qty = v => Math.round(Number(v) * 1000) / 1000;
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= limit && n === qty(n);
const str = (v, max) => typeof v === 'string' && v.length <= max;
const idOk = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v) && !(v in Object.prototype);
export const keyName = name => name.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').replace(/\s+/g,' ');
export const displayQty = q => q.toLocaleString('es-ES', { maximumFractionDigits: 3 });
export const amount = (q, item) => displayQty(q) + ' ' + (item.unit === 'diente' && q !== 1 ? 'dientes' : item.unit);
export const empty = () => ({ version: 1, items: [], recipes: [], plan: {}, manual: {}, legacy: [] });
export function parseState(raw) {
    const s = JSON.parse(raw);
    const okList = (a, max, check) => Array.isArray(a) && a.length <= max && a.every(check);
    const obj = o => !!o && typeof o === 'object' && !Array.isArray(o);
    if (!obj(s) || s.version !== 1 ||
        !okList(s.items, 500, i => obj(i) && idOk(i.id) && str(i.name,80) && i.name.trim() &&
            units.includes(i.unit) && [0,1,2].includes(i.t) && valid(i.stock) && valid(i.pack) &&
            (!i.pack || i.pack >= .001) && str(i.packLabel,40)) ||
        !okList(s.recipes, 300, r => obj(r) && idOk(r.id) && str(r.name,80) && r.name.trim() &&
            str(r.category,80) && str(r.steps,10000) &&
            okList(r.lines,50,l=>obj(l) && idOk(l.id) && valid(l.q) && typeof l.estimated === 'boolean')) ||
        !obj(s.plan) || !obj(s.manual) || !okList(s.legacy, 600, idOk)) throw Error('Copia no válida.');
    const ids = new Set(s.items.map(i=>i.id));
    const recipes = new Set(s.recipes.map(r=>r.id));
    if (ids.size !== s.items.length || new Set(s.items.map(i=>keyName(i.name))).size !== ids.size ||
        recipes.size !== s.recipes.length || s.recipes.some(r=>r.lines.some(l=>!ids.has(l.id))) ||
        Object.entries(s.plan).some(([id,n])=>!recipes.has(id)||!Number.isInteger(n)||n<1||n>99) ||
        Object.entries(s.manual).some(([id,n])=>!ids.has(id)||!valid(n)||!n)) throw Error('Copia no válida.');
    return s;
}
export function recipeNeeds(recipe, times=1) {
    const needs = new Map(), unknown = new Set();
    for (const l of recipe.lines) {
        if (l.estimated || !l.q) unknown.add(l.id);
        else needs.set(l.id, qty((needs.get(l.id) || 0) + l.q * times));
    }
    return { needs, unknown };
}
export function shopping(state) {
    const totals = new Map(), review = new Set();
    for (const r of state.recipes) {
        const times = state.plan[r.id];
        if (!times) continue;
        const {needs, unknown} = recipeNeeds(r,times);
        unknown.forEach(id=>review.add(id));
        for (const [id,q] of needs) totals.set(id, qty((totals.get(id)||0)+q));
    }
    return state.items.flatMap(item=>{
        const need = totals.get(item.id)||0;
        const missing = qty(Math.max(0, need - item.stock) + (state.manual[item.id]||0));
        const count = item.pack ? Math.ceil(Math.round(missing*1000)/Math.round(item.pack*1000)) : 0;
        return missing || review.has(item.id)
            ? [{item, need, missing, count, buy: count ? qty(count*item.pack) : missing, review: review.has(item.id)}]
            : [];
    }).sort((a,b)=>a.item.t-b.item.t || a.item.name.localeCompare(b.item.name,'es'));
}
export function cook(state, id) {
    const r = state.recipes.find(r=>r.id===id);
    if (!r) throw Error('No se encuentra el plato.');
    if (!r.lines.length) throw Error('Vincula al menos un ingrediente para descontar existencias.');
    const {needs,unknown} = recipeNeeds(r);
    if (unknown.size) throw Error('Completa las cantidades pendientes en la receta.');
    const lacking = state.items.filter(i=>i.stock < (needs.get(i.id)||0));
    if (lacking.length) throw Error('Falta en despensa: '+lacking.map(i=>amount(qty(needs.get(i.id)-i.stock),i)+' de '+i.name).join(', ')+'.');
    for (const i of state.items) if (needs.has(i.id)) i.stock=qty(i.stock-needs.get(i.id));
    if (state.plan[id]===1) delete state.plan[id];
    else if (state.plan[id]>1) state.plan[id]--;
}
export function receive(state, selected) {
    const rows = new Map(shopping(state).map(row=>[row.item.id,row]));
    for (const [id,expected] of selected) {
        const row = rows.get(id);
        if (!row?.buy || expected !== row.buy) throw Error('La lista ha cambiado. Revisa las cantidades y vuelve a marcar los productos.');
    }
    for (const [id] of selected) {
        const { item,buy }=rows.get(id);
        item.stock=qty(item.stock+buy);
        delete state.manual[id];
    }
}
export function itemFor(s,name,t,unit,uid) {
    const existing = s.items.find(i=>keyName(i.name)===keyName(name));
    if (existing) return existing;
    const i={id:uid(), name, t, unit, stock:0, pack:0, packLabel:''};
    s.items.push(i);
    return i;
}
export function importLegacy(s, list, cats, uid) {
    let count=0;
    for(const r of list) {
        if (s.legacy.includes(r.id)) continue;
        const category=cats.find(c=>c.id===r.category && !c.removed)?.name || '';
        if(!s.recipes.some(d=>keyName(d.name)===keyName(r.name)&&keyName(d.category)===keyName(category))) {
            const lines=r.ingredients.map(x=>({id:itemFor(s,x.n,x.t,'ud',uid).id,q:0,estimated:true}));
            s.recipes.push({id:uid(),name:r.name,category,steps:'',lines}); count++;
        }
        s.legacy.push(r.id);
    }
    return count;
}
