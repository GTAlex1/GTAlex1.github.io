import { empty, parseState, qty, amount, displayQty, keyName, unitGroups, unitLabel, compatibleUnits, convertQty, recipeAmount, recipeNeeds, shopping, cook, receive, itemFor, importLegacy, maxRecipeMinutes, validRecipeTimes } from './stock.js?v=4';
import { recipes, ingredients, ensureStarterItem, addStarter, preparationFor } from './recipes.js?v=3';
import { catalogo } from './catalogo.js';
import { connect } from './backend.js';
import { mountRecipeEditor, renderPreparation } from './editor.js';

const $ = id => document.getElementById(id);
function unitOptions(current) {
    const select=el('select');
    for(const [label,entries] of unitGroups) {
        const group=el('optgroup');group.label=label;
        for(const [unit,name] of entries)group.append(new Option(name,unit));
        select.append(group);
    }
    select.value=current;
    select.setAttribute('aria-label','Unidad de consumo');
    return select;
}
const uid = () => 'i-'+crypto.randomUUID();
const place = ['Ambiente','Nevera','Congelador'];
const aisles = ['Pasillo seco','Refrigerados','Congelados'];
const dialog = $('edit-dialog'), reader = $('recipe-dialog'), picker = $('meal-picker');
const nav = [...document.querySelectorAll('[data-view]')];
const selected = new Map();
const recipeSearch = $('recipe-search'), clearRecipeSearch = $('recipe-search-clear'), recipeSearchStatus = $('recipe-search-status');
const prefix = 'compra:cocina:v1:';
let cookUndo = null;
let account, backend, state = empty(), view='week', editAction, editEpoch=0, storageReady=false, revision=0, unsubscribe, writing=false, detailId=null, authMode='login', modalRevision=0;
const cookNotice = 'Plato hecho. Existencias actualizadas.';
const undoButtons = ['status','reader-message','picker-message'].map(id=>$(id+'-undo'));
const cloudError = 'No se pudo conectar con tus datos de la cuenta. Vuelve a conectar para comprobar si se guardó el cambio.';
const signupNotice = 'Si se puede crear tu cuenta con ese correo, recibirás un mensaje de verificación. Si ya tienes cuenta, usa el método con el que entras normalmente.';

const el = (tag, text, cls) => {
    const n=document.createElement(tag);
    if(text!=null) n.textContent=text;
    if(cls) n.className=cls;
    return n;
};
const button = (text, fn, cls) => {
    const b=el('button',text,cls);
    b.type='button';
    b.addEventListener('click',async()=>{ try { await fn(); } catch(error) { status(error.message); } });
    return b;
};
const status = message => {
    $('status').textContent=message;
    if(reader.open)$('reader-message').textContent=message;
    if(picker.open)$('picker-message').textContent=message;
};
function setCookUndo(entry) {
    cookUndo=entry;
    for(const b of undoButtons)b.hidden=!entry;
}
async function undoCook() {
    const entry=cookUndo;
    if(!entry||writing)return;
    if(entry.epoch!==editEpoch||entry.revision!==revision) {
        setCookUndo(null);
        return;
    }
    await transact(s=>{
        for(const item of s.items)if(entry.stocks.has(item.id))item.stock=entry.stocks.get(item.id);
        if(entry.plan===undefined)delete s.plan[entry.recipeId];
        else s.plan[entry.recipeId]=entry.plan;
    },'Plato deshecho. Despensa y plan restaurados.');
}
for(const b of undoButtons)b.addEventListener('click',async()=>{
    try { await undoCook(); }
    catch(error) { status(error.message); }
});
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

function starter() {
    const fresh=empty();
    let number=0;
    for(const recipe of recipes) addStarter(fresh,recipe,()=> 'starter-'+(++number));
    return fresh;
}
function stateFrom(raw) { return raw===null ? starter() : parseState(raw); }
function updateSnapshot(snapshot) {
    if(snapshot.revision<revision || (storageReady && snapshot.revision===revision)) return;
    state=stateFrom(snapshot.raw);
    revision=snapshot.revision;
    if(cookUndo&&cookUndo.revision!==revision)setCookUndo(null);
    render();
}
async function transact(fn,message,afterCommit) {
    if(!storageReady||!account) throw Error(cloudError);
    if(writing) throw Error('Espera a que termine el cambio anterior.');
    const epoch=editEpoch, user=account, expected=revision, current=structuredClone(state);
    const result=fn(current);
    const raw=JSON.stringify(current);
    parseState(raw);
    writing=true;
    $('workspace-view').setAttribute('aria-busy','true');
    try {
        const updated=await backend.commitWorkspace(user,expected,raw);
        if(epoch!==editEpoch) return;
        updateSnapshot({revision:updated,raw});
        if(revision===updated) afterCommit?.(result,updated,epoch);
        if(message) status(typeof message==='function'?message(result):message);
        return result;
    } catch (error) {
        if(epoch!==editEpoch) return;
        if(error.code==='conflict') {
            if(error.current) updateSnapshot(error.current);
            else await refreshWorkspace();
            throw Error('Otro dispositivo cambió los datos. Ya se actualizó la vista; vuelve a revisar y repite el cambio.');
        }
        if(error.code==='workspace-too-large')throw Error(error.message);
        $('retry-cloud').hidden=false;
        throw Error(cloudError);
    } finally {
        if(epoch===editEpoch) {
            writing=false;
            $('workspace-view').setAttribute('aria-busy','false');
        }
    }
}
async function refreshWorkspace() {
    if(!account||!backend) return;
    const user=account, epoch=editEpoch;
    $('retry-cloud').hidden=true;
    try {
        const snapshot=await backend.loadWorkspace(user);
        if(epoch!==editEpoch) return;
        updateSnapshot(snapshot);
        storageReady=true;
        $('workspace-view').hidden=false;
        $('workspace-view').inert=false;
        status('');
        unsubscribe?.();
        unsubscribe=backend.watchWorkspace(user, update=>{
            if(epoch!==editEpoch) return;
            try {updateSnapshot(update);} catch {status(cloudError);$('retry-cloud').hidden=false;}
        },()=>{
            if(epoch===editEpoch) {$('retry-cloud').hidden=false;status(cloudError);}
        });
    } catch {
        if(epoch===editEpoch) {status(cloudError);$('retry-cloud').hidden=false;}
    }
}
function oldRaw(user=account) {
    try {return (user && localStorage.getItem(prefix+user.id)) || localStorage.getItem(prefix+'guest');}
    catch {return null;}
}
function accountButtons() {
    $('link-google').hidden=!account||account.google;
    $('add-password').hidden=!account?.google||account.password;
}
function openWorkspace(user) {
    editEpoch++;
    setCookUndo(null);
    dialog.close();
    reader.close();
    picker.close();
    $('auth-dialog').close();
    unsubscribe?.();
    unsubscribe=undefined;
    storageReady=false;
    writing=false;
    revision=0;
    account=user;
    selected.clear();
    recipeSearch.value='';
    clearRecipeSearch.hidden=true;
    recipeSearchStatus.textContent='';
    $('recipe-cards').replaceChildren();
    detailId=null;
    state=empty();
    navigate('week');
    $('workspace-view').hidden=true;
    $('workspace-view').inert=true;
    $('workspace-view').setAttribute('aria-busy','false');
    $('retry-cloud').hidden=true;
    $('login').hidden=!!user;
    $('logout').hidden=!user;
    $('account-email').hidden=!user;
    $('account-email').textContent=user?.email||'';
    $('import-old').hidden=!user;
    $('migrate-local').hidden=!user||!oldRaw(user);
    accountButtons();
    if(user) { status('Cargando tu cocina…'); void refreshWorkspace(); }
    else status('');
}
function navigate(id) {
    if(reader.open)reader.close();
    if(picker.open)picker.close();
    detailId=null;
    view=id;
    for(const section of ['week','pantry','plates','market']) $(section).hidden=section!==view;
    for(const n of nav){
        if(n.dataset.view===(view==='market'?'week':view)) n.setAttribute('aria-current','true');
        else n.removeAttribute('aria-current');
    }
    render();
}
function labelTandas(n) {
    if(n===.5)return '½ tanda';
    if(n===1)return '1 tanda';
    return displayQty(n)+' tandas';
}
function sortedRecipes() {
    return [...state.recipes].sort((a,b)=>a.name.localeCompare(b.name,'es'));
}
function recipeCards() {
    const cards=$('recipe-cards');
    const query=keyName(recipeSearch.value);
    const terms=query ? query.split(' ') : [];
    const recipeList=sortedRecipes();
    let matches=recipeList;
    if(terms.length) {
        const ingredientsById=new Map(state.items.map(i=>[i.id,keyName(i.name)]));
        matches=recipeList.filter(r=>{
            const names=[keyName(r.name),...r.lines.map(line=>ingredientsById.get(line.id)||'')];
            return terms.every(term=>names.some(name=>name.includes(term)));
        });
    }
    clearRecipeSearch.hidden=!recipeSearch.value;
    const message=!query ? '' : matches.length===0 ? 'No hay recetas que coincidan.'
        : matches.length===1 ? '1 receta encontrada.' : matches.length+' recetas encontradas.';
    if(recipeSearchStatus.textContent!==message)recipeSearchStatus.textContent=message;
    cards.replaceChildren();
    if(!state.recipes.length&&!query) cards.append(el('p','Aquí aparecerán tus recetas.'));
    for(const r of matches) {
        const name=button(r.name,()=>openRecipePage(r.id),'recipe-title-button');
        name.dataset.recipeId=r.id;
        name.setAttribute('aria-haspopup','dialog');
        cards.append(name);
    }
}
function pickerCards() {
    const list=$('picker-list');
    const activeId=document.activeElement?.dataset?.planId;
    list.replaceChildren();
    if(!state.recipes.length) list.append(el('p','Aún no tienes recetas. Puedes crear una en Recetario o añadir una base aquí abajo.'));
    for(const r of sortedRecipes()) {
        const row=el('div',null,'picker-row'), count=state.plan[r.id]||0;
        const actions=el('div',null,'card-actions');
        const half=button('+ ½ tanda',()=>changePlan(r.id,.5));
        const add=button('+ 1 tanda',()=>changePlan(r.id,1));
        half.dataset.planId=r.id+'/.5';add.dataset.planId=r.id+'/1';
        half.setAttribute('aria-label','Añadir media tanda de '+r.name);
        add.setAttribute('aria-label','Añadir una tanda de '+r.name);
        const info=el('div');
        info.append(el('strong',r.name));
        if(count)info.append(el('small',labelTandas(count)+(count<=1?' planificada':' planificadas'),'row-details'));
        actions.append(half,add);
        row.append(info,actions);
        list.append(row);
        if(picker.open) [half,add].find(b=>b.dataset.planId===activeId)?.focus();
    }
    const starters=$('starter-cards');starters.replaceChildren();
    for(const r of recipes) if(!state.recipes.some(d=>d.id===r.id||keyName(d.name)===keyName(r.name))) {
        starters.append(button('Añadir '+r.name+' al recetario',()=>transact(s=>addStarter(s,r,uid),'Receta añadida al recetario.')));
    }
    $('starter-panel').hidden=!starters.children.length;
}
let ingredientChecklist = null;
function openRecipePage(id) {
    if(!state.recipes.some(item=>item.id===id))return;
    if(view!=='plates')navigate('plates');
    if(!reader.open||detailId!==id)ingredientChecklist=null;
    detailId=id;
    $('reader-message').textContent=cookUndo ? cookNotice : '';
    renderRecipePage();
    if(!reader.open)reader.showModal();
}
function downloadRecipe(r, items, needs, unknown) {
    const literal = text => String(text).replace(/\s+/g,' ').trim().replace(/[\\\x60*_[\]{}()#+.!<>~&]/g,match=>'\\'+match);
    const ingredients = [];
    for(const [id,q] of needs) {
        const item=items.get(id);
        ingredients.push('- '+literal(item.name)+' · '+literal(recipeAmount(r,item,q)));
    }
    for(const id of unknown) ingredients.push('- '+literal(items.get(id).name)+' · sin cantidad');
    const times=[];
    if(r.activeMinutes!==undefined) times.push('- Manos a la obra: '+r.activeMinutes+' min');
    if(r.totalMinutes!==undefined) times.push('- Tiempo total: '+r.totalMinutes+' min');
    // Keep the recipe's Markdown. Like the preview, don't treat raw HTML as markup.
    const steps=preparationFor(r).trim().replace(/(\x60{3,}[\s\S]*?\x60{3,}|\x60[^\x60\n]*\x60)|\\[<[]|[<[]/g,match=>
        match==='<'||match==='['?'\\'+match:match);
    const raw=['# '+literal(r.name||'Receta'),
        times.length?'## Tiempos\n\n'+times.join('\n'):'',
        '## Ingredientes para una tanda\n\n'+(ingredients.join('\n')||'Sin ingredientes registrados.'),
        '## Preparación\n\n'+(steps||'Sin pasos registrados.')].filter(Boolean).join('\n\n')+'\n';
    const slug=r.name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()
        .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70).replace(/-$/,'');
    saveDownload(raw,'receta-'+(slug||'sin-nombre')+'.md','text/markdown;charset=utf-8');
}
function renderRecipePage() {
    const node=$('recipe-detail'), r=state.recipes.find(item=>item.id===detailId);
    if(!r) { if(reader.open)reader.close(); return; }
    $('recipe-heading').textContent=r.name;
    const card=el('article',null,'recipe-reader');
    const list=el('ul',null,'recipe-parts');
    const {needs,unknown}=recipeNeeds(r);
    const items=new Map(state.items.map(i=>[i.id,i]));
    const ingredientRows=[...needs].map(([id,q])=>{
        const item=items.get(id), amountText=recipeAmount(r,item,q);
        return {key:JSON.stringify([id,amountText]),text:amountText+' · '+item.name+(item.stock<q?' (falta en despensa)':'')};
    });
    for(const id of unknown) ingredientRows.push({key:JSON.stringify([id,null]),text:items.get(id).name+' · sin cantidad',unknown:true});
    const note=el('p',null,'row-details');
    const prepStatus=el('span');
    prepStatus.setAttribute('role','status');
    note.append(prepStatus,' · Marcar aquí no cambia tu despensa.');
    const prepare=button('Preparar ingredientes',()=>{
        ingredientChecklist=ingredientChecklist?null:new Set();
        renderIngredients();
    });
    prepare.setAttribute('aria-controls','recipe-ingredients');
    list.id='recipe-ingredients';
    function updateReadyCount(){
        const count=ingredientRows.filter(row=>ingredientChecklist.has(row.key)).length;
        prepStatus.textContent=count+' de '+ingredientRows.length+' preparados';
    }
    function renderIngredients(){
        const enabled=ingredientChecklist!==null;
        note.hidden=!enabled;
        prepare.textContent=enabled?'Salir de preparación':'Preparar ingredientes';
        prepare.setAttribute('aria-pressed',String(enabled));
        list.classList.toggle('recipe-checklist',enabled);
        list.replaceChildren(...ingredientRows.map(row=>{
            const li=el('li',null,row.unknown?'stock-alert':undefined);
            if(!enabled)li.textContent=row.text;
            else {
                const label=el('label'), check=el('input');
                check.type='checkbox';
                check.checked=ingredientChecklist.has(row.key);
                check.addEventListener('change',()=>{
                    if(!ingredientChecklist)return;
                    if(check.checked)ingredientChecklist.add(row.key);
                    else ingredientChecklist.delete(row.key);
                    updateReadyCount();
                });
                label.append(check,el('span',row.text));
                li.append(label);
            }
            return li;
        }));
        if(enabled)updateReadyCount();
    }
    renderIngredients();
    const actions=el('div',null,'card-actions');
    const plan=state.plan[r.id]||0;
    actions.append(button('Editar receta',()=>openRecipe(r)),button('Planificar 1 tanda',()=>changePlan(r.id,1)),button('Planificar ½ tanda',()=>changePlan(r.id,.5)),
        button('Hacer plato',()=>openCook(r),'primary'));
    actions.append(button('Descargar receta (.md)',()=>downloadRecipe(r,items,needs,unknown)));
    const doc=el('div',null,'recipe-doc');
    if(r.steps) renderPreparation(doc,preparationFor(r));
    else doc.append(el('p','Todavía no has escrito los pasos.'));
    if(r.category)card.append(el('p',r.category,'recipe-kind'));
    const times=[];
    if(r.activeMinutes!==undefined)times.push(r.activeMinutes+' min de trabajo');
    if(r.totalMinutes!==undefined)times.push(r.totalMinutes+' min en total');
    if(times.length)card.append(el('p',times.join(' · '),'row-details'));
    if(plan)card.append(el('p',labelTandas(plan)+' en Comidas','row-details'));
    card.append(actions,el('h3','Ingredientes para una tanda'));
    if(ingredientRows.length)card.append(prepare,note,list);
    else card.append(el('p','Vincula productos de la despensa desde Editar receta para calcular la compra.'));
    card.append(el('h3','Preparación'),doc);
    node.replaceChildren(card);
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
    return transact(s=>{
        if(!s.recipes.some(r=>r.id===id)) throw Error('La receta ya no existe.');
        const next=(s.plan[id]||0)+delta;
        if(next>99) throw Error('Máximo de 99 tandas por receta.');
        if(next>0)s.plan[id]=next;
        else delete s.plan[id];
    },delta>0?'Plato añadido al plan. Aún no se ha gastado nada.':'Plan actualizado.');
}
function weekCards() {
    const plan=$('plan'); plan.replaceChildren();
    const planned=state.recipes.filter(r=>state.plan[r.id]);
    const items=new Map(state.items.map(i=>[i.id,i]));
    if(!planned.length)plan.append(el('p','Aún no hay platos seleccionados. Pulsa «Elegir recetas para la semana».','panel'));
    for(const r of planned) {
        const times=state.plan[r.id];
        const card=el('article',null,'week-card panel');
        const row=el('div',null,'section-head');
        const controls=el('div',null,'serving-controls');
        const minus=button('−½',()=>changePlan(r.id,-.5)),plus=button('+½',()=>changePlan(r.id,.5));
        minus.setAttribute('aria-label','Quitar media tanda de '+r.name);
        plus.setAttribute('aria-label','Añadir media tanda de '+r.name);
        controls.append(minus,el('span',labelTandas(times)),plus);
        row.append(el('h3',r.name),controls);
        card.append(row);
        const {needs,unknown}=recipeNeeds(r,times);
        const list=el('ul',null,'week-ingredients');
        for(const [id,q] of needs) {
            const item=items.get(id), line=el('li');
            line.append(el('span',item.name),el('strong',recipeAmount(r,item,q,times)));
            list.append(line);
        }
        for(const id of unknown) {
            const line=el('li');
            line.append(el('span',items.get(id).name),el('small','Cantidad pendiente','stock-alert'));
            list.append(line);
        }
        card.append(r.lines.length?list:el('p','Este plato todavía no tiene ingredientes vinculados.','stock-alert'));
        plan.append(card);
    }
}
function marketCards() {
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
    if(!rows.length)grid.append(el('p',Object.keys(state.plan).length?'Todo cubierto por la despensa.':'No hay nada que comprar.'));
    $('receive').disabled=!selected.size;
}
function render() {
    if(view==='plates')recipeCards();
    if(view==='pantry')pantryCards();
    if(view==='week')weekCards();
    if(view==='market')marketCards();
    if(reader.open)renderRecipePage();
    if(picker.open)pickerCards();
}
function openEditor(title, fields, action, confirmText='Guardar', wide=false) {
    dialog.classList.toggle('recipe-edit',wide);
    modalRevision=revision;
    $('edit-title').textContent=title;
    $('edit-fields').replaceChildren(...fields);
    $('edit-message').textContent='';
    $('save-edit').textContent=confirmText;
    editAction=action;
    dialog.showModal();
}
function openStock(i) {
    const value=number(i.stock); value.required=true;
    openEditor('Existencias · '+i.name,[block('Cantidad actual ('+unitLabel(i.unit)+')',value)],()=>{
        return transact(s=>{
            const item=s.items.find(x=>x.id===i.id);
            if(!item||item.unit!==i.unit||item.stock!==i.stock) throw Error('Las existencias han cambiado. Cierra y vuelve a abrir.');
            item.stock=qty(value.value);
        },'Despensa actualizada.');
    });
}
function openManual(i) {
    const value=number(state.manual[i.id]||i.pack||1,.001); value.required=true;
    openEditor('Añadir a compra · '+i.name,[el('p','Esta cantidad es extra y se suma a lo que falte para las recetas.'),block('Cantidad extra ('+unitLabel(i.unit)+')',value)],()=>{
        return transact(s=>{
            if(s.items.find(x=>x.id===i.id)?.unit!==i.unit)throw Error('El producto ha cambiado.');
            s.manual[i.id]=qty(value.value);
        },'Producto añadido a Supermercado.');
    });
}
function removeItem(i) {
    return transact(s=>{
        const current=s.items.find(x=>x.id===i.id);
        if(!current||current.stock||s.manual[i.id]||s.recipes.some(r=>r.lines.some(l=>l.id===i.id)))
            throw Error('No puedes quitar un producto con existencias, compras pendientes o recetas asociadas.');
        s.items=s.items.filter(x=>x.id!==i.id);
    },'Producto eliminado.');
}
function openItem(i) {
    const name=textInput(i?.name||'',80,true);
    const unit=unitOptions(i?.unit||'ud');
    const t=dropdown(place.map((p,k)=>[p,k]),i?.t||0);
    const pack=number(i?.pack||''); const packLabel=textInput(i?.packLabel||'',40);
    const packField=block('Cantidad por envase',pack);
    const refreshPack=()=>{packField.firstChild.textContent='Cantidad por envase ('+unitLabel(unit.value)+', opcional)';};
    unit.addEventListener('change',refreshPack);refreshPack();
    const fields=[block('Nombre',name),block('Unidad de consumo',unit),block('Conservación',t),
        packField,block('Nombre del envase (opcional)',packLabel),
        el('p','Elige la medida que usarás en la despensa. Por ejemplo, si un paquete trae 12 dientes de ajo, elige «Diente» y pon 12 por envase.')];
    if(i) fields.push(button('Eliminar producto',async()=>{
        if(modalRevision!==revision)throw Error('Los datos cambiaron. Cierra y vuelve a abrir.');
        if(window.confirm('¿Eliminar «'+i.name+'»?')) { await removeItem(i);dialog.close(); }
    }));
    openEditor(i?'Editar producto':'Nuevo producto',fields,()=>{
        const n=name.value.trim(),u=unit.value;
        if(!n)throw Error('Escribe un nombre.');
        return transact(s=>{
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
    const name=textInput(r?.name||'',80,true), category=textInput(r?.category||'',80);
    const durationInput=v=>{
        const field=number(v??'',1);
        field.max=String(maxRecipeMinutes);
        field.step='1';
        return field;
    };
    const active=durationInput(r?.activeMinutes), total=durationInput(r?.totalMinutes);
    const preparation=el('div');
    const editor=mountRecipeEditor(preparation,preparationFor(r));
    const rows=el('div'), fields=[];
    const sorted=[...state.items].sort((a,b)=>a.name.localeCompare(b.name,'es'));
    function addLine(l={}) {
        if(!sorted.length)throw Error('Primero añade el producto en Despensa.');
        if(fields.length>=50)throw Error('Máximo de 50 ingredientes.');
        const row=el('div',null,'recipe-editor-line');
        const select=dropdown(sorted.map(i=>[i.name,i.id]),l.id||sorted[0].id);
        select.setAttribute('aria-label','Producto');
        const value=number(l.estimated?'':(l.measure?.q??l.q??''),.001);
        const base=sorted.find(i=>i.id===select.value).unit;
        const measure=dropdown(compatibleUnits(base).map(u=>[unitLabel(u),u]),l.measure?.unit||base);
        measure.setAttribute('aria-label','Medida');
        select.addEventListener('change',()=>{
            const next=sorted.find(i=>i.id===select.value).unit;
            const validUnits=compatibleUnits(next);
            measure.replaceChildren(...validUnits.map(u=>new Option(unitLabel(u),u)));
            measure.value=next;
        });
        const record={select,value,measure};
        const remove=button('Quitar',()=>{

            fields.splice(fields.indexOf(record),1);row.remove();
        });
        row.append(block('Producto',select),block('Cantidad',value),block('Medida',measure),remove);
        rows.append(row);fields.push(record);
    }
    (r?.lines||[]).forEach(addLine);
    const formFields=[block('Nombre',name),block('Categoría (opcional)',category),
        block('Manos a la obra (min, opcional)',active),block('Tiempo total (min, opcional)',total),
        el('p','El tiempo total incluye las esperas, como el horneado. Puedes dejar los dos campos vacíos.','row-details'),
        el('p','Indica la cantidad y la medida para una tanda. La compra descuenta el equivalente de la despensa, pero no convierte peso en volumen ni estima tamaños de piezas.'),rows,
        button('Vincular ingrediente',()=>addLine()),el('h3','Preparación'),preparation];
    if(r)formFields.push(button('Eliminar receta',async()=>{
        if(modalRevision!==revision)throw Error('Los datos cambiaron. Cierra y vuelve a abrir.');
        if(!window.confirm('¿Eliminar «'+r.name+'» del recetario y del plan? No se tocarán las existencias.'))return;
        await transact(s=>{s.recipes=s.recipes.filter(x=>x.id!==r.id);delete s.plan[r.id];},'Receta eliminada.');
        dialog.close();
    }));
    openEditor(r?'Editar receta':'Nueva receta',formFields,()=>{
        const n=name.value.trim();
        if(!n)throw Error('Escribe el nombre de la receta.');
        const times={};
        if(active.value!=='')times.activeMinutes=active.valueAsNumber;
        if(total.value!=='')times.totalMinutes=total.valueAsNumber;
        if(!validRecipeTimes(times))throw Error('El tiempo total no puede ser menor que el tiempo de trabajo.');
        const lines=fields.map(({select,value,measure})=>{
            const item=sorted.find(i=>i.id===select.value);
            if(!value.value)return {id:item.id,q:0,estimated:true};
            const input=qty(value.value);
            const q=convertQty(input,measure.value,item.unit);
            if(!(q>0&&q<=1e9)) throw Error('La cantidad de '+item.name+' es demasiado pequeña o grande en '+unitLabel(item.unit)+'.');
            const line={id:item.id,q,estimated:false};
            if(measure.value!==item.unit)line.measure={unit:measure.value,q:input};
            return line;
        });
        const savedId=r?.id||uid();
        return transact(s=>{
            if(lines.some(l=>s.items.find(i=>i.id===l.id)?.unit!==sorted.find(i=>i.id===l.id)?.unit))
                throw Error('Un producto ha cambiado. Cierra y vuelve a abrir la receta.');
            const data={id:savedId,name:n,category:category.value.trim(),steps:editor.getMarkdown().trim(),lines,...times};
            const index=s.recipes.findIndex(x=>x.id===r?.id);
            if(r&&index<0) throw Error('La receta ya no existe.');
            if(index>=0)s.recipes[index]=data;else s.recipes.push(data);
        },'Receta guardada.').then(()=>{if(account&&state.recipes.some(x=>x.id===savedId))openRecipePage(savedId);});
    },'Guardar receta',true);
}
function openCook(r) {
    if(!r.lines.length){status('Vincula al menos un ingrediente para descontar existencias.');return;}
    if(recipeNeeds(r).unknown.size){status('Completa las cantidades pendientes antes de hacer el plato.');openRecipe(r);return;}
    const size=dropdown([['½ tanda (media receta)',.5],['1 tanda (receta entera)',1]],state.plan[r.id]===.5 ? .5 : 1);
    size.setAttribute('aria-label','Cuánto vas a cocinar');
    const list=el('ul',null,'recipe-parts'), warning=el('p',null,'stock-alert');
    warning.setAttribute('role','status');
    const items=new Map(state.items.map(i=>[i.id,i]));
    const preview=()=>{
        const times=Number(size.value), {needs}=recipeNeeds(r,times), missing=[];
        list.replaceChildren();
        for(const [id,q] of needs) {
            const item=items.get(id);
            list.append(el('li',recipeAmount(r,item,q,times)+' de '+item.name));
            if(item.stock<q)missing.push(amount(qty(q-item.stock),item)+' de '+item.name);
        }
        warning.textContent=missing.length?'Falta en despensa: '+missing.join(', ')+'.':'';
        $('edit-message').textContent='';
    };
    openEditor('Hacer plato · '+r.name,[block('Cuánto vas a cocinar',size),el('p','Se descontará de la despensa y, si estaba en Comidas, también del plan.'),list,warning],()=>{
        const times=Number(size.value);
        return transact(s=>{
            const current=s.recipes.find(d=>d.id===r.id);
            if(!current||JSON.stringify(current.lines)!==JSON.stringify(r.lines))throw Error('La receta ha cambiado. Revisa los ingredientes otra vez.');
            const {needs}=recipeNeeds(current,times);
            const stocks=new Map(s.items.filter(item=>needs.has(item.id)).map(item=>[item.id,item.stock]));
            const plan=s.plan[r.id];
            cook(s,r.id,times);
            return {recipeId:r.id,stocks,plan};
        },null,(details,committedRevision,epoch)=>{
            status(cookNotice);
            setCookUndo({...details,revision:committedRevision,epoch});
        });
    },'Confirmar y descontar');
    size.addEventListener('change',preview);
    preview();
}
$('edit-form').addEventListener('submit',async e=>{
    e.preventDefault();
    const epoch=editEpoch;
    $('save-edit').disabled=true;
    $('close-edit').disabled=true;
    try {
        if(dialog.open && modalRevision!==revision) throw Error('Los datos cambiaron en otro dispositivo. Cierra y vuelve a abrir para revisar los cambios.');
        await editAction();
        if(epoch===editEpoch)dialog.close();
    }
    catch(error){if(epoch===editEpoch)$('edit-message').textContent=error.message;}
    finally{$('save-edit').disabled=false;$('close-edit').disabled=false;}
});
dialog.addEventListener('cancel',e=>{if($('save-edit').disabled)e.preventDefault();});
$('close-edit').addEventListener('click',()=>dialog.close());
nav.forEach(n=>n.addEventListener('click',()=>navigate(n.dataset.view)));
$('new-item').addEventListener('click',()=>openItem());
$('new-recipe').addEventListener('click',()=>openRecipe());
$('filter').addEventListener('input',pantryCards);
recipeSearch.addEventListener('input',e=>{if(!e.isComposing)recipeCards();});
recipeSearch.addEventListener('compositionend',recipeCards);
clearRecipeSearch.addEventListener('click',()=>{
    recipeSearch.value='';
    recipeSearch.focus();
    recipeCards();
});
$('apply-products').addEventListener('click',async()=>{
    try {
        await transact(s=>{
            for(const i of Object.values(ingredients))ensureStarterItem(s,i,uid);
            for(const {ingredients:list} of Object.values(catalogo).flat()) for(const {n,t} of list)itemFor(s,n,t,'ud',uid);
        },'Plantilla añadida sin cambiar tus existencias.');
    }catch(error){status(error.message);}
});
$('receive').addEventListener('click',async()=>{
    const checked=new Map(selected);
    if(!checked.size)return;
    try {
        await transact(s=>receive(s,checked),checked.size+' productos pasados a despensa.');
        selected.clear();marketCards();
    }catch(error){selected.clear();status(error.message);marketCards();}
});
function saveDownload(raw, name, type) {
    const url=URL.createObjectURL(new Blob([raw],{type}));
    const a=el('a');a.href=url;a.download=name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function download(raw) {
    saveDownload(raw,'asistente-de-compras-copia.json','application/json');
}
$('export-data').addEventListener('click',()=>{
    if(!storageReady){status('No se puede leer una copia válida.');return;}
    download(JSON.stringify(state,null,2));
});
$('download-local').addEventListener('click',()=>{
    try { const raw=oldRaw(null); if(raw) download(JSON.stringify(parseState(raw),null,2)); }
    catch(error){$('auth-message').textContent=error.message;}
});
function restore(copy) {
    return transact(s=>Object.assign(s,copy),'Copia guardada en tu cuenta.');
}
$('migrate-local').addEventListener('click',async()=>{
    try {
        const data=parseState(oldRaw());
        if(!window.confirm('¿Reemplazar el recetario, la despensa y el plan de esta cuenta con la copia de este navegador? Puedes exportar una copia antes.')) return;
        await restore(data);
    }catch(error){status(error.message);}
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
        if(!window.confirm('¿Reemplazar el recetario, la despensa y el plan de tu cuenta? Puedes exportar una copia antes.'))return;
        await restore(restored);
    }catch(error){status(error.message);}
});
$('import-old').addEventListener('click',async()=>{
    if(!account||!backend)return;
    const user=account, epoch=editEpoch, b=$('import-old');
    b.disabled=true;
    try {
        const {meals,categories}=await backend.listMenu(user);
        if(epoch!==editEpoch)return;
        await transact(s=>importLegacy(s,meals,categories,uid),n=>n
            ? n+' comidas copiadas. Completa sus cantidades cuando quieras.'
            : 'No hay comidas nuevas que copiar.');
    }catch{if(epoch===editEpoch)status('No se pudo copiar la lista antigua. No se cambió nada en Firebase.');}
    finally{b.disabled=false;}
});
const authDialog=$('auth-dialog');
function setAuthMode(mode) {
    authMode=mode;
    const add=mode==='add-password', signup=mode==='signup';
    $('auth-title').textContent=add?'Añadir contraseña':signup?'Crear una cuenta':'Iniciar sesión';
    $('auth-submit').textContent=add?'Guardar contraseña':signup?'Crear cuenta':'Entrar';
    $('auth-mode').textContent=signup?'Ya tengo cuenta':'Crear una cuenta';
    $('auth-mode').hidden=add;
    $('dialog-google').hidden=add;
    $('download-local').hidden=add||!oldRaw(null);
    $('auth-email').readOnly=add;
    $('auth-email').value=add?account.email:$('auth-email').value;
    $('auth-password').value='';
    $('auth-password').minLength=signup||add?8:0;
    $('auth-password').autocomplete=signup||add?'new-password':'current-password';
    $('auth-message').textContent='';
}
function openAuth(mode='login') {
    $('auth-form').reset();
    setAuthMode(mode);
    if(!authDialog.open) authDialog.showModal();
}
function googleFailure(error) {
    if(error.code==='auth/popup-blocked')return 'Permite las ventanas emergentes para entrar con Google.';
    if(error.code==='auth/popup-closed-by-user'||error.code==='auth/cancelled-popup-request')return 'No se completó el inicio de sesión con Google.';
    if(error.code==='auth/operation-not-allowed'||error.code==='auth/unauthorized-domain')return 'Google no está disponible en este momento. Puedes entrar con correo.';
    return 'No se pudo iniciar sesión. Inténtalo de nuevo o usa el método habitual.';
}
async function googleLogin(link=false) {
    const control=link?$('link-google'):$('dialog-google');
    const show=m=>{if(authDialog.open)$('auth-message').textContent=m;else status(m);};
    if(!backend){show('Inicio de sesión no disponible. Inténtalo en un momento.');return;}
    control.disabled=true;
    const epoch=editEpoch;
    try {
        if(link&&account) {
            const linked=await backend.linkGoogle(account);
            if(epoch===editEpoch) {account.google=linked;accountButtons();show('Google vinculado a esta cuenta.');}
        } else await backend.signInGoogle();
    }catch(error){if(epoch===editEpoch)show(googleFailure(error));}
    finally{control.disabled=false;}
}
$('login').addEventListener('click',()=>openAuth());
$('dialog-google').addEventListener('click',()=>void googleLogin());
$('link-google').addEventListener('click',()=>void googleLogin(true));
$('add-password').addEventListener('click',()=>openAuth('add-password'));
$('retry-cloud').addEventListener('click',()=>void refreshWorkspace());
$('choose-meals').addEventListener('click',()=>{
    $('picker-message').textContent=cookUndo ? cookNotice : '';
    pickerCards();
    picker.showModal();
});
$('close-picker').addEventListener('click',()=>picker.close());
$('close-recipe').addEventListener('click',()=>reader.close());
reader.addEventListener('close',()=>{
    if(reader.open)return;
    const id=detailId;
    detailId=null;
    ingredientChecklist=null;
    if(view==='plates'&&id&&storageReady&&!dialog.open) {
        [...$('recipe-cards').querySelectorAll('button')].find(btn=>btn.dataset.recipeId===id)?.focus();
    }
});
$('to-market').addEventListener('click',()=>{navigate('market');$('market-title').focus();});
$('back-to-week').addEventListener('click',()=>{navigate('week');$('to-market').focus();});
$('close-auth').addEventListener('click',()=>authDialog.close());
authDialog.addEventListener('close',()=>{$('auth-password').value='';});
$('auth-mode').addEventListener('click',()=>setAuthMode(authMode==='login'?'signup':'login'));
$('auth-form').addEventListener('submit',async e=>{
    e.preventDefault();
    const feedback=$('auth-message'), mode=authMode, epoch=editEpoch;
    if(!backend){feedback.textContent='Inicio de sesión no disponible.';return;}
    const email=$('auth-email').value.trim(),password=$('auth-password').value;
    $('auth-fields').disabled=true;
    feedback.textContent='';
    try {
        if(mode==='signup') {
            await backend.signUp(email,password);
            if(epoch===editEpoch)feedback.textContent=signupNotice;
        } else if(mode==='add-password') {
            const linked=await backend.addPassword(account,password);
            if(epoch!==editEpoch)return;
            if(!linked)throw Error('No se pudo verificar el cambio. Vuelve a entrar con Google.');
            account.password=true;accountButtons();authDialog.close();status('Contraseña añadida a tu cuenta.');
        } else {
            const notice=await backend.signIn(email,password);
            if(epoch===editEpoch&&notice)feedback.textContent='No se pudo iniciar sesión. Revisa tus datos o usa el método habitual.';
        }
    } catch(error) {
        if(epoch===editEpoch) feedback.textContent=mode==='add-password'?error.message:
            mode==='signup'?signupNotice:'No se pudo iniciar sesión. Revisa tus datos o usa el método habitual.';
    } finally {
        $('auth-password').value='';
        $('auth-fields').disabled=false;
    }
});
$('logout').addEventListener('click',async()=>{
    if(!backend||writing)return;
    try {await backend.signOut();}catch {status('No se pudo cerrar sesión.');}
});
status('Conectando…');
let authLoaded=false;
connect(user=>{
    if(!authLoaded||user?.id!==account?.id) {authLoaded=true;openWorkspace(user);}
}, {workspace:true}).then(result=>{backend=result;}).catch(()=>{
    status('Inicio de sesión no disponible. Prueba a recargar.');
});
