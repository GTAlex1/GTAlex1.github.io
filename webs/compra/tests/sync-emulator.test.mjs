import assert from 'node:assert/strict';
import { deleteApp, initializeApp } from 'firebase/app';
import * as api from 'firebase/firestore';
import { createWorkspaceSync } from '../sync.js';

const projectId = 'demo-compra-sync';
const host = '127.0.0.1';
const port = 8846;
const apps = [];
const dbs = [];
function client(name, id, verified) {
    const app = initializeApp({projectId, apiKey:'synthetic-key', appId:'synthetic'}, name);
    apps.push(app);
    const db = api.getFirestore(app);
    dbs.push(db);
    if (id) api.connectFirestoreEmulator(db, host, port, {mockUserToken:{sub:id, email_verified:verified}});
    else api.connectFirestoreEmulator(db, host, port);
    return {db, sync:createWorkspaceSync({api, db})};
}
const alice = {id:'alice'}, bob = {id:'bob'};
const path = (db,id) => api.doc(db, 'shopping_users', id, 'workspaces', 'cocina');
const denied = {code:'permission-denied'};

try {
    const a=client('alice-a','alice',true), a2=client('alice-b','alice',true),
        b=client('bob','bob',true), unverified=client('unverified','alice',false), guest=client('guest');
    assert.deepEqual(await a.sync.loadWorkspace(alice), {revision:0,raw:null});
    await assert.rejects(guest.sync.loadWorkspace(alice), denied);
    await assert.rejects(unverified.sync.loadWorkspace(alice), denied);
    await assert.rejects(b.sync.loadWorkspace(alice), denied);
    await assert.rejects(b.sync.commitWorkspace(alice,0,'{}'), denied);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:2, raw:'{}'}), denied);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:1, raw:'{}', unexpected:true}), denied);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:1, raw:'[]'}), denied);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:1, raw:'{'+'x'.repeat(240000)+'}'}), denied);
    assert.equal(await a.sync.commitWorkspace(alice,0,'{"provisions":1}'), 1);
    assert.equal(await b.sync.commitWorkspace(bob,0,'{"personalRecipes":3}'), 1);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:1, raw:'{}'}), denied);
    await assert.rejects(api.setDoc(path(a.db,alice.id), {revision:3, raw:'{}'}), denied);
    await assert.rejects(api.deleteDoc(path(a.db,alice.id)), denied);
    await assert.rejects(api.getDocs(api.collection(a.db, 'shopping_users', alice.id,'workspaces')), denied);
    const writes=await Promise.allSettled([
        a.sync.commitWorkspace(alice,1,'{"left":true}'), a2.sync.commitWorkspace(alice,1,'{"right":true}')
    ]);
    assert.equal(writes.filter(w=>w.status==='fulfilled').length,1);
    assert.equal(writes.find(w=>w.status==='rejected').reason.code,'conflict');
    assert.equal((await a2.sync.loadWorkspace(alice)).revision,2);
    assert.deepEqual(await b.sync.loadWorkspace(bob), {revision:1,raw:'{"personalRecipes":3}'});
    const old = api.doc(a.db,'shopping_users',alice.id,'meals','old-meal');
    await api.setDoc(old,{name:'Original',category:'',ingredients:[{n:'patata',t:0}]});
    assert.equal((await api.getDocFromServer(old)).data().name,'Original');
    await assert.rejects(api.getDocFromServer(api.doc(b.db,'shopping_users',alice.id,'meals','old-meal')), denied);
    console.log('Firestore emulator: owner + verification isolation, schema/limit and monotonic revision, deny delete/list, concurrent write protection, and legacy rules PASS.');
} finally {
    await Promise.all(dbs.map(db=>api.terminate(db)));
    await Promise.all(apps.map(app=>deleteApp(app)));
}
