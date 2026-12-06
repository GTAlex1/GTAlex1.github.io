const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.TEST_BASE || 'http://127.0.0.1:8762/webs/compra/';
(async () => {
    const browser = await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
    const docs = new Map(), errors = [];
    let signupOk = false, regularOk=false;
    const mock = `export async function connect(onUser) {
      let user;
      setTimeout(()=>onUser(null),0);
      const record = () => document.body.dataset.testAccount;
      return {
        signInGoogle:async()=>{user={id:record(),email:'test@example.invalid',google:true,password:false};onUser(user);},
        signIn:async()=>{if(!document.body.dataset.signinOk)throw Error('EMAIL_EXISTS');user={id:record(),email:'test@example.invalid',google:true,password:true};onUser(user);},
        signUp:async()=>{if(!document.body.dataset.signupOk)throw Error('EMAIL_EXISTS');},
        addPassword:async()=>true,
        signOut:async()=>onUser(null),
        async loadWorkspace(u){return window.mockCloud('load',u.id);},
        async commitWorkspace(u,r,raw){return window.mockCloud('commit',u.id,r,raw);},
        watchWorkspace(){return ()=>{};}
      };
    }`;
    const page = async (id) => {
        const p=await browser.newPage({viewport:{width:360,height:800}});
        p.on('pageerror', error=>errors.push(String(error)));
        await p.route('**/compra/backend.js',r=>r.fulfill({contentType:'text/javascript',body:mock}));
        await p.exposeFunction('mockCloud',(op,uid,expected,raw)=>{
            const old=docs.get(uid)||{revision:0,raw:null};
            if(op==='load')return old;
            assert.equal(expected,old.revision);
            docs.set(uid,{revision:expected+1,raw});
            return expected+1;
        });
        await p.goto(base);
        await p.evaluate(({id,signupOk,regularOk})=>{
            document.body.dataset.testAccount=id;
            if(signupOk)document.body.dataset.signupOk='1';
            if(regularOk)document.body.dataset.signinOk='1';
        },{id,signupOk,regularOk});
        return p;
    };
    const a=await page('alice');
    assert.equal(await a.locator('#workspace-view').isVisible(),false);
    await a.locator('#login').click();
    await a.getByRole('button',{name:'Crear una cuenta'}).click();
    await a.getByLabel('Correo electrónico').fill('test@example.invalid');
    await a.getByLabel('Contraseña',{exact:true}).fill('synthetic-secret-123');
    await a.getByRole('button',{name:'Crear cuenta',exact:true}).click();
    await a.getByText('Si se puede crear tu cuenta con ese correo',{exact:false}).waitFor();
    const publicSignup=await a.locator('#auth-message').textContent();
    await a.evaluate(()=>{document.body.dataset.signupOk='1';});
    await a.getByLabel('Contraseña',{exact:true}).fill('synthetic-secret-123');
    await a.getByRole('button',{name:'Crear cuenta',exact:true}).click();
    await a.getByText(publicSignup,{exact:true}).waitFor();
    await a.locator('#close-auth').click();
    await a.locator('#login').click();
    await a.getByRole('button',{name:'Continuar con Google'}).click();
    await a.getByRole('button',{name:/Recetario/}).click();
    await a.getByRole('button',{name:'Yakimeshi con pollo teriyaki'}).click();
    await a.locator('#recipe-dialog').getByRole('heading',{name:'Yakimeshi con pollo teriyaki'}).waitFor();
    await a.keyboard.press('Escape');
    await a.locator('#recipe-dialog').waitFor({state:'hidden'});
    await a.locator('[data-view="week"]').click();
    await a.locator('#choose-meals').click();
    await a.getByRole('button',{name:'Añadir una tanda de Yakimeshi con pollo teriyaki'}).click();
    await a.locator('#picker-list').getByText('1 tanda planificada').waitFor();
    await a.locator('#close-picker').click();
    assert.match(await a.locator('#plan').textContent(),/Ajo1 diente/);
    await a.locator('#to-market').click();
    await a.locator('#market-title').waitFor();
    assert.match(await a.locator('#shopping').textContent(),/Ajo/);
    assert.equal(await a.locator('#week').isVisible(),false);
    await a.locator('#back-to-week').click();
    await a.locator('[data-view="plates"]').click();
    await a.getByRole('button',{name:'Nueva receta'}).click();
    await a.getByLabel('Nombre',{exact:true}).fill('Receta de prueba');
    await a.locator('#edit-dialog input[type=file]').setInputFiles({name:'prueba.md',mimeType:'text/markdown',buffer:Buffer.from('## Mezcla\n\n**Paso uno**')});
    await a.locator('.recipe-editor-body').getByText('Paso uno').waitFor();
    await a.getByRole('button',{name:'Guardar receta'}).click();
    await a.locator('#recipe-detail').getByRole('heading',{name:'Mezcla'}).waitFor();
    assert.match(docs.get('alice').raw,/Paso uno/);
    await a.locator('#close-recipe').click();
    await a.getByText('Tus datos y copias').click();
    await a.getByRole('button',{name:'Añadir contraseña'}).click();
    await a.getByLabel('Contraseña',{exact:true}).fill('synthetic-secret-123');
    await a.getByRole('button',{name:'Guardar contraseña'}).click();
    await a.getByText('Contraseña añadida a tu cuenta.').waitFor();
    regularOk=true;
    const next=await page('alice');
    await next.locator('#login').click();
    await next.getByLabel('Correo electrónico').fill('test@example.invalid');
    await next.getByLabel('Contraseña',{exact:true}).fill('synthetic-secret-123');
    await next.getByRole('button',{name:'Entrar',exact:true}).click();
    await next.getByRole('button',{name:/Recetario/}).click();
    await next.getByRole('button',{name:'Receta de prueba'}).waitFor();
    const other=await page('bob');
    await other.locator('#login').click();
    await other.getByRole('button',{name:'Continuar con Google'}).click();
    await other.getByRole('button',{name:/Recetario/}).click();
    await other.getByRole('button',{name:'Yakimeshi con pollo teriyaki'}).waitFor();
    assert.equal(await other.getByRole('button',{name:'Receta de prueba'}).count(),0);
    assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    await browser.close();
    console.log('Mobile: guest gate, generic signup response, weekly breakdown, separated supermarket, modal recipe, rich Markdown editor, same-account methods and cross-account isolation with mock backend pass.');
})().catch(error=>{console.error(error);process.exit(1)});
