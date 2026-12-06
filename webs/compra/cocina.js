import { empty, parseState, qty, amount, displayQty, keyName, units, recipeNeeds, shopping, cook, receive, itemFor, importLegacy } from './stock.js';
import { recipes, ingredients, ensureStarterItem, addStarter } from './recipes.js';
import { catalogo } from './catalogo.js';
import { connect } from './backend.js';

const $ = id => document.getElementById(id);
const uid = () => 'i-'+crypto.randomUUID();
const place = ['Ambiente','Nevera','Congelador'];
const aisles = ['Pasillo seco','Refrigerados','Congelados'];
const dialog = $('edit-dialog');
const nav = [...document.querySelectorAll('[data-view]')];
const selected = new Map();
const opened = new Set();
const prefix = 'compra:cocina:v1:';
let account, backend, state = empty(), view='plates', editAction, editEpoch=0, storageReady=false;
const storageKey = () => prefix+(account?.id ?? 'guest');

const el = (tag, text, cls) => {
    const n=document.createElement(tag);
    if(text!=null) n.textContent=text;
    if(cls) n.className=cls;
    return n;
};
const button = (text, fn, cls) => {
    const b=el('button',text,cls);
    b.type='button';
    b.addEventListener('click',()=>{ try { fn(); } catch(error) { status(error.message); } });
    return b;
};
const status = message => { $('status').textContent=message; };
const block = (name, field) => {
    const label=el('label',name);
    label.append(field);
    return label;
};
const input=(value='',type='text')=>{const x=el('input'); x.type=type;x.value=value;return x;};
const textInput=(v,max,required=false)=>{const x=input(v);x.maxLength=max;x.required=required;return x;};
const number=(v,min=0)=>{const x=input(v,'number');x.min=String(min);x.max='1000000000';x.step='.001';return x;};
const dropdown=(values,current)=> {
    const s=el('select');
    for(const [label,value] of values)s.add(new Option(label,value));
    s.value=String(current);
    return s;
};

function read() {
    const raw=localStorage.getItem(storageKey());
    if(raw!==null) return parseState(raw);
    const fresh=empty();
    for(const recipe of recipes) addStarter(fresh,recipe,uid);
    return fresh;
}
function transact(fn,message) {
    if(!storageReady) throw Error('No se puede guardar en este navegador. Revisa el almacenamiento.');
    const current=read();
    const result=fn(current);
    const raw=JSON.stringify(current);
    parseState(raw);
    localStorage.setItem(storageKey(),raw);
    state=current;
    render();
    if(message) status(typeof message==='function'?message(result):message);
    return result;
}
function openWorkspace(user) {
    editEpoch++;
    dialog.close();
    account=user;
    selected.clear();
    opened.clear();
    $('import-old').hidden=!user;
    $('workspace-view').inert=false;
    $('storage-note').textContent=user
        ? 'Recetario y despensa de tu cuenta guardados en este navegador. Usa una copia para moverlos a otro dispositivo.'
        : 'Recetario y despensa sin cuenta, guardados solo en este navegador. Usa una copia para moverlos a otro dispositivo o a tu cuenta.';
    try {
        state=read();
        storageReady=true;
        if(localStorage.getItem(storageKey())===null) localStorage.setItem(storageKey(),JSON.stringify(state));
        status('');
    } catch {
        storageReady=false;
        state=empty();
        status('No se han podido leer los datos guardados. No se han sobrescrito.');
    }
    render();
}
function navigate(id) {
    view=id;
    for(const n of nav){
        const current=n.dataset.view===view;
        $(n.dataset.view).hidden=!current;
        if(current) n.setAttribute('aria-current','true');
        else n.removeAttribute('aria-current');
    }
    render();
}
function recipeCards() {
    const cards=$('recipe-cards');
    cards.replaceChildren();
    if(!state.recipes.length) cards.append(el('p','Aquí aparecerán tus recetas.'));
    for(const r of state.recipes) {
        const card=el('article',null,'card');
        const details=el('details');
        details.open=opened.has(r.id);
        details.addEventListener('toggle',()=>{ if(!details.isConnected) return; if (details.open) opened.add(r.id); else opened.delete(r.id); });
        const list=el('ul',null,'recipe-parts');
        const {needs,unknown}=recipeNeeds(r);
        for(const [id,q] of needs) {
            const item=state.items.find(i=>i.id===id);
            list.append(el('li',amount(q,item)+' · '+item.name+(item.stock<q?' (falta en despensa)':'')));
        }
        for(const id of unknown) list.append(el('li',state.items.find(i=>i.id===id).name+' · sin cantidad', 'stock-alert'));
        details.append(el('summary','Ingredientes y preparación'),list,
            el('p',r.steps||'Aún no has escrito los pasos.','recipe-steps'));
        const actions=el('div',null,'card-actions');
        const planned=state.plan[r.id]||0;
        actions.append(button(planned?'Planificar otra vez':'Planificar',()=>changePlan(r.id,1)),
            button('Hacer plato',()=>openCook(r),'primary'),button('Editar',()=>openRecipe(r)));
        card.append(el('p',r.category||'Sin categoría','recipe-kind'),el('h3',r.name));
        if(planned) card.append(el('p',displayQty(planned)+' en el plan'));
        card.append(details,actions);cards.append(card);
    }
    const starters=$('starter-cards');starters.replaceChildren();
    for(const r of recipes) if(!state.recipes.some(d=>d.id===r.id||keyName(d.name)===keyName(r.name))) {
        starters.append(button('Añadir '+r.name,()=>transact(s=>addStarter(s,r,uid),'Receta añadida.')));
    }
    $('starter-panel').hidden=!starters.children.length;
}
function pantryCards() {
    const cards=$('pantry-cards');
    const filter=keyName($('filter').value);
    const items=[...state.items].filter(i=>keyName(i.name).includes(filter)).sort((a,b)=>a.name.localeCompare(b.name,'es'));
    cards.replaceChildren();
    if(!items.length) cards.append(el('p',filter?'No hay productos que coincidan.':'Añade los productos que usas o aplica la plantilla.'));
    for(const i of items) {
        const card=el('article',null,'card');
        const actions=el('div',null,'card-actions');
        actions.append(button('Ajustar existencias',()=>openStock(i)),button('Editar',()=>openItem(i)),
            button('Añadir a compra',()=>openManual(i)));
        card.append(el('h3',i.name),el('p',amount(i.stock,i),'stock-qty'),el('p',
            place[i.t]+(i.pack?' · '+(i.packLabel||'envase')+' de '+amount(i.pack,i):'')),actions);
        cards.append(card);
    }
}
function changePlan(id, delta) {
    transact(s=>{
        if(!s.recipes.some(r=>r.id===id)) throw Error('La receta ya no existe.');
        const next=(s.plan[id]||0)+delta;
        if(next>99) throw Error('Máximo de 99 tandas por receta.');
        if(next>0)s.plan[id]=next;
        else delete s.plan[id];
    },delta>0?'Plato añadido al plan. Aún no se ha gastado nada.':'Plan actualizado.');
}
function weekCards() {
    const plan=$('plan'); plan.replaceChildren(el('h3','Platos planificados'));
    const planned=state.recipes.filter(r=>state.plan[r.id]);
    if(!planned.length)plan.append(el('p','Aún no hay platos seleccionados. Puedes añadirlos desde Recetario.'));
    for(const r of planned) {
        const row=el('div',null,'plan-row');
        const minus=button('−',()=>changePlan(r.id,-1)),plus=button('+',()=>changePlan(r.id,1));
        minus.setAttribute('aria-label','Quitar una tanda de '+r.name);
        plus.setAttribute('aria-label','Añadir una tanda de '+r.name);
        row.append(el('strong',r.name),minus,el('span',state.plan[r.id]+' tandas'),plus);
        plan.append(row);
    }
    const grid=$('shopping');grid.replaceChildren();
    const rows=shopping(state);
    for(const [id,n] of selected) if(!rows.some(r=>r.item.id===id&&r.buy===n)) selected.delete(id);
    for(let t=0;t<3;t++) {
        const matches=rows.filter(r=>r.item.t===t);
        if(!matches.length) continue;
        const card=el('section',null,'card');
        card.append(el('h3',aisles[t]));
        for(const {item,buy,missing,count,review} of matches) {
            const row=el('div',null,'plan-row');
            const desc=el('span',item.name);
            if(buy) {
                const check=input('','checkbox');
                check.checked=selected.has(item.id);
                check.addEventListener('change',()=>{
                    if(check.checked)selected.set(item.id,buy);else selected.delete(item.id);
                    $('receive').disabled=!selected.size;
                });
                const label=el('label',null,'check');
                const detail=count ? count+' × '+(item.packLabel||'envase')+' de '+amount(item.pack,item) : amount(buy,item);
                desc.append(el('small',detail+(count?' · faltan '+amount(missing,item):''),'row-details'));
                label.append(check,desc);row.append(label);
            } else row.append(desc);
            if(review) row.append(el('small','Hay una receta sin cantidad para este producto.','stock-alert'));
            if(state.manual[item.id]) row.append(button('Quitar compra manual',()=>transact(s=>{delete s.manual[item.id];},'Compra manual eliminada.')));
            card.append(row);
        }
        grid.append(card);
    }
    if(!rows.length)grid.append(el('p',planned.length?'Todo cubierto por la despensa.':'No hay nada que comprar.'));
    $('receive').disabled=!selected.size;
}
function render() {
    if(view==='plates')recipeCards();
    if(view==='pantry')pantryCards();
    if(view==='week')weekCards();
}
function openEditor(title, fields, action, confirmText='Guardar') {
    $('edit-title').textContent=title;
    $('edit-fields').replaceChildren(...fields);
    $('edit-message').textContent='';
    $('save-edit').textContent=confirmText;
    editAction=action;
    dialog.showModal();
}
function openStock(i) {
    const value=number(i.stock); value.required=true;
    openEditor('Existencias · '+i.name,[block('Cantidad actual ('+i.unit+')',value)],()=>{
        transact(s=>{
            const item=s.items.find(x=>x.id===i.id);
            if(!item||item.unit!==i.unit||item.stock!==i.stock) throw Error('Las existencias han cambiado. Cierra y vuelve a abrir.');
            item.stock=qty(value.value);
        },'Despensa actualizada.');
    });
}
function openManual(i) {
    const value=number(state.manual[i.id]||i.pack||1,.001); value.required=true;
    openEditor('Añadir a compra · '+i.name,[el('p','Esta cantidad es extra y se suma a lo que falte para las recetas.'),block('Cantidad extra ('+i.unit+')',value)],()=>{
        transact(s=>{
            if(s.items.find(x=>x.id===i.id)?.unit!==i.unit)throw Error('El producto ha cambiado.');
            s.manual[i.id]=qty(value.value);
        },'Producto añadido a Semana y compra.');
    });
}
function removeItem(i) {
    transact(s=>{
        const current=s.items.find(x=>x.id===i.id);
        if(!current||current.stock||s.manual[i.id]||s.recipes.some(r=>r.lines.some(l=>l.id===i.id)))
            throw Error('No puedes quitar un producto con existencias, compras pendientes o recetas asociadas.');
        s.items=s.items.filter(x=>x.id!==i.id);
    },'Producto eliminado.');
}
function openItem(i) {
    const name=textInput(i?.name||'',80,true);
    const unit=dropdown(units.map(u=>[u,u]),i?.unit||'ud');
    const t=dropdown(place.map((p,k)=>[p,k]),i?.t||0);
    const pack=number(i?.pack||''); const packLabel=textInput(i?.packLabel||'',40);
    const fields=[block('Nombre',name),block('Unidad de consumo',unit),block('Conservación',t),
        block('Cantidad por envase (opcional)',pack),block('Nombre del envase (opcional)',packLabel),
        el('p','Ejemplo: para ajo, elige «diente» y escribe cuántos dientes trae el paquete. Si lo compras a granel, deja la cantidad por envase en blanco.')];
    if(i) fields.push(button('Eliminar producto',()=>{
        if(window.confirm('¿Eliminar «'+i.name+'»?')) { removeItem(i);dialog.close(); }
    }));
    openEditor(i?'Editar producto':'Nuevo producto',fields,()=>{
        const n=name.value.trim(),u=unit.value;
        if(!n)throw Error('Escribe un nombre.');
        transact(s=>{
            if(s.items.some(x=>x.id!==i?.id&&keyName(x.name)===keyName(n))) throw Error('Ya existe un producto con ese nombre.');
            const current=s.items.find(x=>x.id===i?.id);
            if(i&&!current) throw Error('El producto ya no existe.');
            if(current&&current.unit!==u&&(current.stock||s.manual[i.id]||s.recipes.some(r=>r.lines.some(l=>l.id===i.id))))
                throw Error('Para no mezclar cantidades, no se puede cambiar la unidad de un producto que ya se usa.');
            const id=current?.id||uid();
            const next={id,name:n,unit:u,t:Number(t.value),stock:current?.stock||0,pack:qty(pack.value),packLabel:pack.value?packLabel.value.trim():''};
            if(current)Object.assign(current,next);else s.items.push(next);
        },'Producto guardado.');
    });
}
function openRecipe(r) {
    if(!state.items.length) {navigate('pantry');openItem();status('Crea un producto antes de añadir la receta.');return;}
    const name=textInput(r?.name||'',80,true), category=textInput(r?.category||'',80);
    const steps=el('textarea');steps.maxLength=4000;steps.value=r?.steps||'';
    const rows=el('div'), fields=[];
    const sorted=[...state.items].sort((a,b)=>a.name.localeCompare(b.name,'es'));
    function addLine(l={}) {
        if(fields.length>=50)throw Error('Máximo de 50 ingredientes.');
        const row=el('div',null,'recipe-editor-line');
        const select=dropdown(sorted.map(i=>[i.name+' ('+i.unit+')',i.id]),l.id||sorted[0].id);
        const value=number(l.estimated?'':(l.q??''),.001);
        const record={select,value};
        const remove=button('Quitar',()=>{
            if(fields.length<=1)return;
            fields.splice(fields.indexOf(record),1);row.remove();
        });
        row.append(block('Producto',select),block('Cantidad',value),remove);
        rows.append(row);fields.push(record);
    }
    (r?.lines||[undefined]).forEach(addLine);
    const formFields=[block('Nombre',name),block('Categoría (opcional)',category),
        el('p','Cantidades para hacer el plato una vez. Si dejas una sin completar, podrás planificar el plato, pero no descontarlo.'),rows,
        button('Añadir ingrediente',()=>addLine()),block('Preparación (un paso por línea)',steps)];
    if(r)formFields.push(button('Eliminar receta',()=>{
        if(!window.confirm('¿Eliminar «'+r.name+'» del recetario y del plan? No se tocarán las existencias.'))return;
        transact(s=>{s.recipes=s.recipes.filter(x=>x.id!==r.id);delete s.plan[r.id];},'Receta eliminada.');
        dialog.close();
    }));
    openEditor(r?'Editar receta':'Nueva receta',formFields,()=>{
        const n=name.value.trim();
        if(!n)throw Error('Escribe el nombre de la receta.');
        const lines=fields.map(({select,value})=>({id:select.value,q:qty(value.value),estimated:!value.value}));
        transact(s=>{
            if(lines.some(l=>s.items.find(i=>i.id===l.id)?.unit!==sorted.find(i=>i.id===l.id)?.unit))
                throw Error('Un producto ha cambiado. Cierra y vuelve a abrir la receta.');
            const data={id:r?.id||uid(),name:n,category:category.value.trim(),steps:steps.value.trim(),lines};
            const index=s.recipes.findIndex(x=>x.id===r?.id);
            if(r&&index<0) throw Error('La receta ya no existe.');
            if(index>=0)s.recipes[index]=data;else s.recipes.push(data);
        },'Receta guardada.');
    });
}
function openCook(r) {
    const list=el('ul',null,'recipe-parts');
    const {needs,unknown}=recipeNeeds(r);
    for(const [id,q] of needs) {
        const i=state.items.find(x=>x.id===id);list.append(el('li',amount(q,i)+' de '+i.name));
    }
    const lacking=state.items.filter(i=>i.stock<(needs.get(i.id)||0));
    if(unknown.size){status('Completa las cantidades pendientes antes de hacer el plato.');openRecipe(r);return;}
    if(lacking.length){status('Falta en despensa: '+lacking.map(i=>amount(qty(needs.get(i.id)-i.stock),i)+' de '+i.name).join(', ')+'. Puedes planificar el plato para llevar los faltantes a compra.');return;}
    openEditor('Hacer plato · '+r.name,[el('p','Se descontará una tanda de la despensa. Si estaba en el plan, se quitará una tanda.'),list],()=>{
        transact(s=>{
            const current=s.recipes.find(d=>d.id===r.id);
            if(!current||JSON.stringify(current.lines)!==JSON.stringify(r.lines))throw Error('La receta ha cambiado. Revisa los ingredientes otra vez.');
            cook(s,r.id);
        },'Plato hecho. Existencias actualizadas.');
    },'Confirmar y descontar');
}
$('edit-form').addEventListener('submit',e=>{
    e.preventDefault();
    try {editAction();dialog.close();}catch(error){$('edit-message').textContent=error.message;}
});
$('close-edit').addEventListener('click',()=>dialog.close());
nav.forEach(n=>n.addEventListener('click',()=>navigate(n.dataset.view)));
$('new-item').addEventListener('click',()=>openItem());
$('new-recipe').addEventListener('click',()=>openRecipe());
$('filter').addEventListener('input',pantryCards);
$('apply-products').addEventListener('click',()=>{
    try {
        transact(s=>{
            for(const i of Object.values(ingredients))ensureStarterItem(s,i,uid);
            for(const {ingredients:list} of Object.values(catalogo).flat()) for(const {n,t} of list)itemFor(s,n,t,'ud',uid);
        },'Plantilla añadida sin cambiar tus existencias.');
    }catch(error){status(error.message);}
});
$('receive').addEventListener('click',()=>{
    const checked=new Map(selected);
    if(!checked.size)return;
    try {
        transact(s=>receive(s,checked),checked.size+' productos pasados a despensa.');
        selected.clear();weekCards();
    }catch(error){selected.clear();status(error.message);weekCards();}
});
$('export-data').addEventListener('click',()=>{
    if(!storageReady){status('No se puede leer una copia válida.');return;}
    try {
        const url=URL.createObjectURL(new Blob([JSON.stringify(read(),null,2)],{type:'application/json'}));
        const a=el('a');a.href=url;a.download='asistente-de-compras-copia.json';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch{status('No se pudo exportar la copia.');}
});
$('import-data').addEventListener('click',()=>$('backup-file').click());
$('backup-file').addEventListener('change',async()=>{
    const input=$('backup-file'), file=input.files[0], epoch=editEpoch;
    input.value='';
    if(!file)return;
    try {
        if(file.size>2e6)throw Error('La copia es demasiado grande.');
        const restored=parseState(await file.text());
        if(epoch!==editEpoch)return;
        if(!window.confirm('¿Reemplazar el recetario, la despensa y el plan de este navegador? Puedes exportar una copia antes.'))return;
        localStorage.setItem(storageKey(),JSON.stringify(restored));
        state=restored;storageReady=true;selected.clear();opened.clear();
        render();status('Copia restaurada.');
    }catch(error){status(error.message);}
});
$('import-old').addEventListener('click',async()=>{
    if(!account||!backend)return;
    const user=account, epoch=editEpoch, b=$('import-old');
    b.disabled=true;
    try {
        const {meals,categories}=await backend.listMenu(user);
        if(epoch!==editEpoch)return;
        transact(s=>importLegacy(s,meals,categories,uid),n=>n
            ? n+' comidas copiadas. Completa sus cantidades cuando quieras.'
            : 'No hay comidas nuevas que copiar.');
    }catch{if(epoch===editEpoch)status('No se pudo copiar la lista antigua. No se cambió nada en Firebase.');}
    finally{b.disabled=false;}
});
window.addEventListener('storage',e=>{
    if(e.key!==storageKey()||!e.newValue)return;
    try {state=parseState(e.newValue); render();}catch{status('No se pudieron leer los cambios de la otra pestaña.');}
});
status('Cargando recetario…');
let authLoaded=false;
const fallback=setTimeout(()=>{
    if(!authLoaded){authLoaded=true;openWorkspace(null);}
},3500);
connect(user=>{
    clearTimeout(fallback);
    if(!authLoaded||user?.id!==account?.id) {authLoaded=true;openWorkspace(user);}
}).then(result=>{backend=result;}).catch(()=>{
    clearTimeout(fallback);
    if(!authLoaded){authLoaded=true;openWorkspace(null);}
});
