const maxSize = 240000;
const maxRevision = 2147483647;
const newError = (code, message) => Object.assign(new Error(message), { code });
const isRevision = n => Number.isInteger(n) && n >= 0 && n <= maxRevision;
const isRaw = raw => typeof raw === 'string' && raw.length >= 2 && raw.length <= maxSize
    && raw.startsWith('{') && raw.endsWith('}');

function inputError(code, message) { throw newError(code, message); }

function parseSnapshot(snapshot) {
    if (!snapshot.exists()) return { revision: 0, raw: null };
    const data = snapshot.data();
    if (!data || Object.keys(data).length !== 2 || !Object.hasOwn(data, 'revision')
        || !Object.hasOwn(data, 'raw') || !isRevision(data.revision) || !data.revision || !isRaw(data.raw)) {
        inputError('invalid-workspace', 'La copia de la cuenta no tiene un formato compatible.');
    }
    return { revision: data.revision, raw: data.raw };
}

function conflict(current) {
    const error = newError('conflict', 'La cuenta cambió en otro dispositivo. Revisa los cambios antes de volver a guardar.');
    error.current = current;
    return error;
}

export function createWorkspaceSync({api, db}) {
    function documentFor(user) {
        const uid = user?.id;
        if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/') || uid === '.' || uid === '..') {
            inputError('invalid-account', 'Inicia sesión con una cuenta verificada.');
        }
        return api.doc(db, 'shopping_users', uid, 'workspaces', 'cocina');
    }

    return {
        async loadWorkspace(user) {
            return parseSnapshot(await api.getDocFromServer(documentFor(user)));
        },
        async commitWorkspace(user, expectedRevision, raw) {
            const ref = documentFor(user);
            if (!isRevision(expectedRevision) || expectedRevision === maxRevision) {
                inputError('invalid-revision', 'La versión guardada no es válida.');
            }
            if (typeof raw === 'string' && raw.length > maxSize) {
                inputError('workspace-too-large', 'Tu recetario y despensa superan el espacio de sincronización.');
            }
            if (!isRaw(raw)) inputError('invalid-workspace', 'La copia no tiene un formato compatible.');
            // Firestore may run this function again; never mutate UI or caller state from inside the transaction.
            try {
                return await api.runTransaction(db, async tx => {
                    const current = parseSnapshot(await tx.get(ref));
                    if (current.revision !== expectedRevision) throw conflict(current);
                    const revision = expectedRevision + 1;
                    tx.set(ref, { revision, raw });
                    return revision;
                });
            } catch (error) {
                // In a race, Rules can reject the stale revision before the SDK retries the transaction.
                // Re-read only the same account and report conflict only if the revision really changed.
                if (error?.code === 'permission-denied' || error?.code === 'aborted') {
                    const current = await api.getDocFromServer(ref).then(parseSnapshot).catch(() => null);
                    if (current && current.revision !== expectedRevision) throw conflict(current);
                }
                throw error;
            }
        },
        watchWorkspace(user, onChange, onError = () => {}) {
            let last = null;
            return api.onSnapshot(documentFor(user), { includeMetadataChanges: true }, snapshot => {
                if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
                let data;
                try {
                    data = parseSnapshot(snapshot);
                } catch (error) {
                    onError(error);
                    return;
                }
                if (last?.revision === data.revision && last?.raw === data.raw) return;
                last = data;
                onChange(data);
            }, onError);
        }
    };
}
