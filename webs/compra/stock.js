// Only standardised mass/volume measures convert automatically; pieces and informal measures stay distinct.
export const unitGroups = [
    ['Peso', [['mg','Miligramo','mg','mg',.001],['g','Gramo','g','g',1],['kg','Kilogramo','kg','kg',1000],['oz','Onza','onza','onzas',28.349523125],['lb','Libra','libra','libras',453.59237]]],
    ['Volumen', [['ml','Mililitro','ml','ml',1],['cl','Centilitro','cl','cl',10],['dl','Decilitro','dl','dl',100],['l','Litro','l','l',1000],['cucharadita','Cucharadita medidora (5 ml)','cucharadita','cucharaditas',5],['cucharada','Cucharada medidora (15 ml)','cucharada','cucharadas',15],['taza','Taza medidora (250 ml)','taza','tazas',250]]],
    ['Piezas y cortes', [['ud','Unidad','ud','ud'],['pieza','Pieza','pieza','piezas'],['diente','Diente','diente','dientes'],['cabeza','Cabeza','cabeza','cabezas'],['bulbo','Bulbo','bulbo','bulbos'],['tallo','Tallo','tallo','tallos'],['rama','Rama','rama','ramas'],['ramita','Ramita','ramita','ramitas'],['hoja','Hoja','hoja','hojas'],['manojo','Manojo','manojo','manojos'],['gajo','Gajo','gajo','gajos'],['rodaja','Rodaja','rodaja','rodajas'],['rebanada','Rebanada','rebanada','rebanadas'],['loncha','Loncha','loncha','lonchas'],['filete','Filete','filete','filetes'],['tira','Tira','tira','tiras'],['cubo','Cubo','cubo','cubos'],['trozo','Trozo','trozo','trozos']]],
    ['Cantidades de cocina', [['pizca','Pizca','pizca','pizcas'],['pellizco','Pellizco','pellizco','pellizcos'],['gota','Gota','gota','gotas'],['chorrito','Chorrito','chorrito','chorritos'],['puñado','Puñado','puñado','puñados'],['vaso','Vaso (sin equivalencia fija)','vaso','vasos'],['cacito','Cacito (sin equivalencia fija)','cacito','cacitos'],['punta','Punta de cuchillo','punta de cuchillo','puntas de cuchillo']]],
    ['Envases y porciones', [['bolsa','Bolsa','bolsa','bolsas'],['sobre','Sobre','sobre','sobres'],['lata','Lata','lata','latas'],['bote','Bote','bote','botes'],['tarro','Tarro','tarro','tarros'],['botella','Botella','botella','botellas'],['brik','Brik','brik','briks'],['paquete','Paquete','paquete','paquetes'],['bandeja','Bandeja','bandeja','bandejas'],['barra','Barra','barra','barras'],['tableta','Tableta','tableta','tabletas'],['pastilla','Pastilla','pastilla','pastillas'],['ración','Ración','ración','raciones'],['docena','Docena','docena','docenas']]],
];
const unitInfo = new Map(unitGroups.flatMap(([group, entries])=>entries.map(([key,label,one,many,factor])=>[key,{group,label,one,many,factor}])));
export const units = [...unitInfo.keys()];
export const unitLabel = unit => unitInfo.get(unit)?.label ?? unit;
export function compatibleUnits(unit) {
    const info=unitInfo.get(unit);
    if(!info?.factor)return [unit];
    return units.filter(key=>unitInfo.get(key).group===info.group);
}
export function convertQty(q, from, to) {
    if(from===to && unitInfo.has(from))return qty(q);
    const a=unitInfo.get(from), b=unitInfo.get(to);
    if(!a?.factor||!b?.factor||a.group!==b.group)return null;
    return qty(q*a.factor/b.factor);
}
const limit = 1e9;
export const qty = v => Math.round(Number(v) * 1000) / 1000;
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= limit && n === qty(n);
const str = (v, max) => typeof v === 'string' && v.length <= max;
const idOk = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v) && !(v in Object.prototype);
export const keyName = name => name.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').replace(/\s+/g,' ');
export const displayQty = q => q.toLocaleString('es-ES', { maximumFractionDigits: 3 });
export const amount = (q, item) => displayQty(q) + ' ' + ((q===1?unitInfo.get(item.unit)?.one:unitInfo.get(item.unit)?.many)??item.unit);
export function recipeAmount(recipe,item,baseQty,times=1) {
    const known=recipe.lines.filter(l=>l.id===item.id&&!l.estimated&&l.q);
    const unit=known[0]?.measure?.unit;
    if(unit&&known.every(l=>l.measure?.unit===unit)) {
        const value=qty(known.reduce((sum,l)=>sum+l.measure.q,0)*times);
        return amount(value,{unit});
    }
    return amount(baseQty,item);
}
export const empty = () => ({ version: 1, items: [], recipes: [], plan: {}, manual: {}, legacy: [] });
export const maxRecipeMinutes = 10080;
const validMinutes = n => Number.isInteger(n) && n >= 1 && n <= maxRecipeMinutes;
export function validRecipeTimes({ activeMinutes, totalMinutes }) {
    return (activeMinutes === undefined || validMinutes(activeMinutes)) &&
        (totalMinutes === undefined || validMinutes(totalMinutes)) &&
        (activeMinutes === undefined || totalMinutes === undefined || activeMinutes <= totalMinutes);
}
export function parseState(raw) {
    const s = JSON.parse(raw);
    const okList = (a, max, check) => Array.isArray(a) && a.length <= max && a.every(check);
    const obj = o => !!o && typeof o === 'object' && !Array.isArray(o);
    if (!obj(s) || s.version !== 1 ||
        !okList(s.items, 500, i => obj(i) && idOk(i.id) && str(i.name,80) && i.name.trim() &&
            units.includes(i.unit) && [0,1,2].includes(i.t) && valid(i.stock) && valid(i.pack) &&
            (!i.pack || i.pack >= .001) && str(i.packLabel,40)) ||
        !okList(s.recipes, 300, r => obj(r) && idOk(r.id) && str(r.name,80) && r.name.trim() &&
            str(r.category,80) && str(r.steps,10000) && validRecipeTimes(r) &&
            okList(r.lines,50,l=>obj(l) && idOk(l.id) && valid(l.q) && typeof l.estimated === 'boolean')) ||
        !obj(s.plan) || !obj(s.manual) || !okList(s.legacy, 600, idOk)) throw Error('Copia no válida.');
    const byId = new Map(s.items.map(i=>[i.id,i]));
    const ids = new Set(byId.keys());
    const recipes = new Set(s.recipes.map(r=>r.id));
    if (ids.size !== s.items.length || new Set(s.items.map(i=>keyName(i.name))).size !== ids.size ||
        recipes.size !== s.recipes.length || s.recipes.some(r=>r.lines.some(l=>{
            const item=byId.get(l.id);
            if(!item)return true;
            if(!Object.hasOwn(l,'measure'))return false;
            const m=l.measure;
            return !obj(m)||l.estimated||!valid(m.q)||!m.q||!units.includes(m.unit)||
                !l.q||convertQty(m.q,m.unit,item.unit)!==l.q;
        })) ||
        Object.entries(s.plan).some(([id,n])=>!recipes.has(id)||!Number.isInteger(n*2)||n<.5||n>99) ||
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
export function cook(state, id, times=1) {
    if(times!==.5&&times!==1)throw Error('Elige media tanda o una tanda.');
    const r = state.recipes.find(r=>r.id===id);
    if (!r) throw Error('No se encuentra el plato.');
    if (!r.lines.length) throw Error('Vincula al menos un ingrediente para descontar existencias.');
    const {needs,unknown} = recipeNeeds(r,times);
    if (unknown.size) throw Error('Completa las cantidades pendientes en la receta.');
    const lacking = state.items.filter(i=>i.stock < (needs.get(i.id)||0));
    if (lacking.length) throw Error('Falta en despensa: '+lacking.map(i=>amount(qty(needs.get(i.id)-i.stock),i)+' de '+i.name).join(', ')+'.');
    for (const i of state.items) if (needs.has(i.id)) i.stock=qty(i.stock-needs.get(i.id));
    const remaining = (state.plan[id] || 0) - times;
    if (remaining > 0) state.plan[id] = remaining;
    else delete state.plan[id];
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
