# Asistente de compras

En **Mis comidas**, cada cuenta puede empezar desde cero o pulsar **Aplicar plantilla** para copiar una selección inicial de categorías y platos. La plantilla se puede aplicar una vez por cuenta. Puedes editar tus platos y gestionar tus categorías. Al quitar una categoría, sus platos pasan a **Sin categoría**.

## Firebase

El frontend usa el proyecto `listadelacompr4` y el proveedor de correo y contraseña. Para guardar comidas, el usuario debe confirmar primero su correo. [firestore.rules](firestore.rules) contiene las reglas del proyecto. Comprueba que la versión publicada en Firebase coincide con este archivo después de editar las reglas.

La sesión se conserva en la pestaña. Todas las páginas del mismo origen comparten su perímetro de confianza. Un origen dedicado aislaría el asistente de las otras webs y permitiría aplicar `frame-ancestors` con una cabecera HTTP.

## Recetario, despensa y compra

La pantalla principal permite editar recetas con cantidades, registrar existencias y planificar cuántas veces vas a hacer cada plato. La compra suma esas cantidades y resta las existencias una vez por producto. Si el producto tiene formato de envase, redondea únicamente el faltante a envases completos. «Pasar lo marcado a despensa» registra lo comprado; «Hacer plato» confirma y descuenta una tanda, siempre que haya existencias y cantidades suficientes.

El recetario nuevo se guarda en el navegador (separado entre invitado y cada cuenta). Usa «Tus datos y copias» para moverlo a otro navegador. La lista clásica y Firebase siguen sin cambios de esquema: para copiar tus comidas, inicia sesión en la lista clásica, vuelve al recetario y elige «Copiar mis comidas antiguas». La copia no borra los originales. Las recetas antiguas sin cantidades quedan marcadas para revisión: la app no inventa cantidades ni las descuenta.

## Comprobaciones

- Lógica de existencias y compra: `node --test tests/stock.test.mjs` (Node 22+).
- Recorrido móvil: sirve la raíz del repositorio en el puerto 8760 y ejecuta `node tests/mobile.cjs` con Playwright y Chromium disponibles (puedes indicar `CHROME_BIN` o `TEST_BASE`). No utiliza una cuenta real ni Firebase.
