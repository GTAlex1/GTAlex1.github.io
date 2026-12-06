import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceSync } from '../sync.js';

const snap = (data, metadata = {}) => ({ metadata, exists: () => data !== undefined, data: () => data });

function fakeSDK() {
    const documents = new Map(), listeners = new Map(), writes = [], reads = [];
    let queue = Promise.resolve();
    const api = {
        doc: (db, ...segments) => { assert.equal(db, 'fixtureDb'); return segments.join('/'); },
        getDocFromServer: async ref => { reads.push(ref); return snap(documents.get(ref)); },
        runTransaction: (db, work) => {
            assert.equal(db, 'fixtureDb');
            const result = queue.then(async () => {
                const staged = new Map();
                const value = await work({
                    get: async ref => snap(documents.get(ref)),
                    set: (ref, data) => staged.set(ref, data)
                });
                for (const [ref, data] of staged) {
                    writes.push({ref, data});
                    documents.set(ref, data);
                }
                return value;
            });
            queue = result.catch(() => {});
            return result;
        },
        onSnapshot: (ref, options, onSnapshot, onError) => {
            assert.deepEqual(options, { includeMetadataChanges: true });
            listeners.set(ref, { onSnapshot, onError });
            return () => listeners.delete(ref);
        }
    };
    return { api, sync: createWorkspaceSync({api, db: 'fixtureDb'}), documents, listeners, writes, reads };
}

const user = id => ({id});
const path = id => 'shopping_users/'+id+'/workspaces/cocina';

test('initial revision is zero, creates revision 1 and server loads remain independent between accounts', async () => {
    const { sync, reads, writes } = fakeSDK();
    assert.deepEqual(await sync.loadWorkspace(user('a')), { revision: 0, raw: null });
    assert.equal(await sync.commitWorkspace(user('a'), 0, '{"plan":{}}'), 1);
    assert.deepEqual(await sync.loadWorkspace(user('a')), { revision: 1, raw: '{"plan":{}}' });
    assert.deepEqual(await sync.loadWorkspace(user('b')), { revision: 0, raw: null });
    assert.deepEqual(reads, [path('a'), path('a'), path('b')]);
    assert.deepEqual(writes, [{ref: path('a'), data: {revision: 1, raw: '{"plan":{}}'}}]);
});

test('same-revision concurrent commits cannot overwrite each other; explicit retry is possible', async () => {
    const { sync, writes } = fakeSDK();
    const [first, second] = await Promise.allSettled([
        sync.commitWorkspace(user('a'), 0, '{"first":1}'),
        sync.commitWorkspace(user('a'), 0, '{"second":1}')
    ]);
    assert.deepEqual(first, {status:'fulfilled',value:1});
    assert.equal(second.status, 'rejected');
    assert.equal(second.reason.code, 'conflict');
    assert.deepEqual(second.reason.current, {revision:1, raw:'{"first":1}'});
    assert.equal(writes.length, 1);
    assert.equal(await sync.commitWorkspace(user('a'), 1, '{"first":1,"second":1}'), 2);
});

test('listener ignores cache, pending writes and duplicate data and respects unsubscribe', () => {
    const { sync, listeners } = fakeSDK();
    const values = [], errs = [];
    const stop = sync.watchWorkspace(user('a'), value=>values.push(value), err=>errs.push(err.code));
    const { onSnapshot, onError } = listeners.get(path('a'));
    const good = {revision:1, raw:'{}'};
    onSnapshot(snap(undefined, {fromCache:true}));
    onSnapshot(snap(good, {hasPendingWrites:true}));
    onSnapshot(snap(good));
    onSnapshot(snap(good));
    onSnapshot(snap({revision:-1, raw:'{}'}));
    onError({code:'permission-denied'});
    assert.deepEqual(values, [good]);
    assert.deepEqual(errs, ['invalid-workspace','permission-denied']);
    stop();
    assert.equal(listeners.size, 0);
});

test('requires a valid UID and rejects unsupported revisions or oversized writes before SDK', async () => {
    const { sync, writes } = fakeSDK();
    await assert.rejects(sync.loadWorkspace(user('a/b')), {code:'invalid-account'});
    await assert.rejects(sync.commitWorkspace(user('a'), -1, '{}'), {code:'invalid-revision'});
    await assert.rejects(sync.commitWorkspace(user('a'), 0, '[]'), {code:'invalid-workspace'});
    await assert.rejects(sync.commitWorkspace(user('a'), 0, '{' + 'x'.repeat(240000) + '}'), {code:'workspace-too-large'});
    assert.equal(writes.length, 0);
});

test('does not replace corrupt server data', async () => {
    const { sync, documents, writes } = fakeSDK();
    documents.set(path('a'), {revision:1, raw:'{}', unexpected:true});
    await assert.rejects(sync.loadWorkspace(user('a')), {code:'invalid-workspace'});
    await assert.rejects(sync.commitWorkspace(user('a'), 1, '{}'), {code:'invalid-workspace'});
    assert.equal(writes.length, 0);
});

test('stale revision denial from Rules is mapped to conflict only after a same-account server read', async () => {
    const { api, documents } = fakeSDK();
    api.runTransaction = async () => { throw Object.assign(new Error('Rules denied stale write'), {code:'permission-denied'}); };
    const sync = createWorkspaceSync({api, db: 'fixtureDb'});
    documents.set(path('a'), {revision:2, raw:'{"remote":true}'});
    await assert.rejects(sync.commitWorkspace(user('a'), 1, '{}'), error =>
        error.code === 'conflict' && error.current.revision === 2);
    await assert.rejects(sync.commitWorkspace(user('a'), 2, '{}'), {code:'permission-denied'});
    api.getDocFromServer = async () => { throw Object.assign(new Error('No access to read'), {code:'permission-denied'}); };
    await assert.rejects(sync.commitWorkspace(user('a'), 1, '{}'), {code:'permission-denied'});
});
