import { firebaseConfig } from './config.js';

export async function connect(onAccount, options = {}) {
    const [appSdk, authSdk, dbSdk] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore-lite.js')
    ]);
    const app = appSdk.initializeApp(firebaseConfig);
    const auth = authSdk.initializeAuth(app, {
        persistence: authSdk.browserSessionPersistence,
        ...options.workspace && { popupRedirectResolver: authSdk.browserPopupRedirectResolver }
    });
    auth.languageCode = 'es';
    const db = dbSdk.getFirestore(app);
    let workspaces;
    if (options.workspace) {
        const [full, sync] = await Promise.all([
            import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'),
            import('./sync.js')
        ]);
        workspaces = sync.createWorkspaceSync({api: full, db: full.getFirestore(app)});
    }
    const provider = () => {
        const p = new authSdk.GoogleAuthProvider();
        p.setCustomParameters({prompt: 'select_account'});
        return p;
    };
    const userItems = (user, path) => dbSdk.collection(db, 'shopping_users', user.id, path);
    const meals = user => userItems(user, 'meals');
    const categories = user => userItems(user, 'categories');
    const templateMarker = user => dbSdk.doc(userItems(user, 'settings'), 'template');
    const entries = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    authSdk.onAuthStateChanged(auth, user => {
        setTimeout(() => onAccount(user?.emailVerified ? { id: user.uid, email: user.email, google: user.providerData.some(p => p.providerId === 'google.com'), password: user.providerData.some(p => p.providerId === 'password') } : null), 0);
    });

    return {
        canSignUp: true,
        ...workspaces,
        async signInGoogle() {
            await authSdk.signInWithPopup(auth, provider());
        },
        async linkGoogle(expectedUser) {
            const user = auth.currentUser;
            if (!user || user.uid !== expectedUser.id || !user.emailVerified) throw Error('Vuelve a iniciar sesión primero.');
            const result = await authSdk.linkWithPopup(user, provider());
            return result.user.providerData.some(p => p.providerId === 'google.com');
        },
        async addPassword(expectedUser, password) {
            const user = auth.currentUser;
            if (!user || user.uid !== expectedUser.id || !user.emailVerified || !user.email ||
                !user.providerData.some(p => p.providerId === 'google.com') ||
                user.providerData.some(p => p.providerId === 'password')) throw Error('Vuelve a iniciar sesión primero.');
            // Link to this verified UID; without idToken the endpoint would create a new account.
            const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(firebaseConfig.apiKey), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ idToken: await user.getIdToken(), email: user.email, password, returnSecureToken: false })
            });
            if (!response.ok) {
                const details = await response.json().catch(() => null);
                const code = details?.error?.message || '';
                if (/CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(code)) throw Error('Cierra sesión, vuelve a entrar con Google y repite el paso.');
                if (/PASSWORD/.test(code)) throw Error('Esa contraseña no cumple los requisitos.');
                throw Error('No se pudo añadir la contraseña. No se creó ninguna cuenta.');
            }
            await authSdk.reload(user);
            return user.providerData.some(p => p.providerId === 'password');
        },
        async signIn(email, password) {
            const { user } = await authSdk.signInWithEmailAndPassword(auth, email, password);
            if (user.emailVerified) return;
            try {
                await authSdk.sendEmailVerification(user);
            } finally {
                await authSdk.signOut(auth);
            }
            return 'Confirma tu cuenta desde el correo que te acabamos de enviar y vuelve a entrar.';
        },
        async signUp(email, password) {
            const { user } = await authSdk.createUserWithEmailAndPassword(auth, email, password);
            try {
                await authSdk.sendEmailVerification(user);
            } finally {
                await authSdk.signOut(auth);
            }
        },
        async signOut() {
            await authSdk.signOut(auth);
        },
        async listMenu(user) {
            const [mealData, categoryData, marker] = await Promise.all([
                dbSdk.getDocs(meals(user)), dbSdk.getDocs(categories(user)), dbSdk.getDoc(templateMarker(user))
            ]);
            return { meals: entries(mealData), categories: entries(categoryData), templateApplied: marker.exists() };
        },
        async saveCategory(user, id, name) {
            const ref = id ? dbSdk.doc(categories(user), id) : dbSdk.doc(categories(user));
            const data = { name, removed: false };
            await dbSdk.setDoc(ref, data);
            return { ...data, id: ref.id };
        },
        async removeCategory(user, category) {
            await dbSdk.setDoc(dbSdk.doc(categories(user), category.id), { name: category.name, removed: true });
        },
        async applyTemplate(user, template, currentCategories, currentMeals) {
            const batch = dbSdk.writeBatch(db);
            batch.set(templateMarker(user), { applied: true });
            for (const [name, dishes] of template) {
                const sameName = [...currentCategories.values()].find(category =>
                    !category.removed && category.name.localeCompare(name, 'es', { sensitivity: 'base' }) === 0);
                const category = currentCategories.get(name) ?? sameName;
                if (category?.removed) continue;
                const id = category?.id ?? name;
                if (!category || category.legacy) {
                    batch.set(dbSdk.doc(categories(user), id), { name, removed: false });
                }
                for (const dish of dishes) {
                    if (currentMeals.some(meal => meal.category === id &&
                        meal.name.localeCompare(dish.name, 'es', { sensitivity: 'base' }) === 0)) continue;
                    batch.set(dbSdk.doc(meals(user)), { ...dish, category: id });
                }
            }
            await batch.commit();
        },
        async saveMeal(user, id, meal) {
            if (id) {
                await dbSdk.updateDoc(dbSdk.doc(meals(user), id), meal);
            } else {
                const created = await dbSdk.addDoc(meals(user), meal);
                id = created.id;
            }
            return { ...meal, id };
        },
        async deleteMeal(user, id) {
            await dbSdk.deleteDoc(dbSdk.doc(meals(user), id));
        }
    };
}
