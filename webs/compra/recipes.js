import { keyName, itemFor } from './stock.js';

export const ingredients = {
    arroz: ['Arroz cocido para microondas','g',0,167,'bolsita'],
    pollo: ['Pollo','g',1], huevo:['Huevo','ud',1], cebolla:['Cebolla','ud',0,1,'pieza'],
    ajo:['Ajo','diente',0], teriyaki:['Teriyaki','ml',0], soja:['Soja','ml',0],
    aceite:['Aceite de oliva','ml',0], trigo:['Tortitas de trigo','ud',0],
    bacon:['Bacon','g',1], mozzarella:['Mozzarella','g',1],
    patatas:['Patatas congeladas','g',2], jamon:['Jamón York','g',1], cheddar:['Salsa cheddar-bacon','ml',0],
    tomate:['Tomate frito','g',0], pan:['Barra de pan','ud',0]
};
export const recipes = [
    {id:'yakimeshi', name:'Yakimeshi con pollo teriyaki', category:'Cenas · Japón',
     needs:{arroz:334,pollo:200,huevo:2,cebolla:.25,ajo:1,teriyaki:45,soja:22.5,aceite:15},
     steps:`Pica muy fino ¼ de cebolla y 1 diente de ajo. Corta el pollo en dados usando otra tabla, o lava bien la tabla y el cuchillo antes de usarlos para las verduras.
Dora el pollo con un poco de aceite hasta que esté hecho por dentro (74 °C). Baja el fuego, añade 3 cucharadas grandes de teriyaki y mezcla 30–60 segundos. Reserva el pollo en un plato limpio.
Pocha la cebolla 3–4 minutos. Añade el ajo 30 segundos y luego los huevos; remueve hasta que estén cuajados.
Calienta dos bolsitas de arroz de 167 g según el envase. Añádelas a la sartén con un poco más de aceite en vez de mantequilla, y saltea unos 3 minutos.
Baja el fuego y añade 1 cucharada grande de soja y el pollo. Prueba y añade hasta ½ cucharada más de soja. Sirve y echa el picante al gusto.
Los 200 g de pollo y 15 ml de aceite son orientativos. Puedes ajustar la soja al final; el ajo está incluido para la próxima vez.`},
    {id:'quesadillas', name:'Quesadillas de jamón y queso',category:'Cenas',needs:{trigo:2,mozzarella:80,jamon:40},
     steps:'Reparte el jamón y la mozzarella en una mitad de cada tortilla. Dobla y dora en la sartén unos 2 minutos por lado hasta que se funda el queso. Puedes omitir el jamón si editas los ingredientes. Cantidades orientativas.'},
    {id:'pizza', name:'Pizza casera',category:'Cenas',needs:{trigo:1,tomate:35,mozzarella:70,jamon:40},
     steps:'Usa una tortilla de trigo como base. Extiende el tomate frito y reparte la mozzarella y el jamón. Cocina en la freidora de aire unos 5–7 minutos a 180 °C, vigilando que no se queme. Cantidades orientativas.'},
    {id:'fosters', name:'Patatas estilo Foster’s',category:'Cenas',needs:{patatas:500,bacon:125,mozzarella:80,cheddar:30},
     steps:'Haz 500 g de patatas en la freidora de aire según el envase. Dora aparte 125 g de bacon troceado. Monta con mozzarella y salsa cheddar-bacon. Puedes terminar con las salsas que prefieras. Cantidades de queso y salsa orientativas.'},
    {id:'panini',name:'Panini de bacon y huevo',category:'Cenas',needs:{pan:.5,tomate:30,bacon:40,huevo:2,mozzarella:60},
     steps:'Abre media barra en dos. Unta las mitades con tomate frito y reparte tres lonchas de bacon ya cocinado. Cubre con mozzarella y mete en la freidora de aire unos 5 minutos a 180 °C. Al sacar, pon un huevo cocinado encima de cada mitad y añade picante si quieres. El peso del bacon, el tomate y el queso es orientativo.'}
];
export function ensureStarterItem(s, entry, uid) {
    const [name,unit,t,pack=0,packLabel='']=entry;
    const i=s.items.find(i=>keyName(i.name)===keyName(name));
    if(i) return i;
    const fresh=itemFor(s,name,t,unit,uid);
    Object.assign(fresh,{pack,packLabel});
    return fresh;
}
export function addStarter(s, source, uid) {
    if(s.recipes.some(r=>r.id===source.id || keyName(r.name)===keyName(source.name))) return false;
    const lines=Object.entries(source.needs).map(([k,q])=>{
        const i=ensureStarterItem(s,ingredients[k],uid);
        if(i.unit!==ingredients[k][1]) return {id:i.id,q:0,estimated:true};
        return {id:i.id,q,estimated:false};
    });
    s.recipes.push({id:source.id,name:source.name,category:source.category,steps:source.steps,lines});
    return true;
}
