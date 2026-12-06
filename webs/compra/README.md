# Asistente de compras

- **Comidas:** planifica tandas y compra solo lo que falta. Si un producto se vende por envases, la lista redondea únicamente el faltante. Pasa lo marcado como comprado a la despensa.
- **Despensa:** edita productos, unidades de consumo, existencias y tamaño de envase. También puedes añadir compras manuales.
- **Recetario:** abre un plato para ver ingredientes y preparación, o edítalo con una barra de formato. Importa Markdown como preparación; vincula los ingredientes por separado para calcular stock. «Hacer plato» confirma y descuenta una tanda, siempre que haya existencias y cantidades suficientes.

El nuevo espacio se guarda por cuenta verificada. Las operaciones esperan confirmación del servidor; si otro dispositivo cambió los datos, se actualiza la vista y se pide revisar la operación en lugar de sobrescribir. «Tus datos y copias» permite exportar una copia, recuperar voluntariamente los datos del navegador anterior o copiar las comidas antiguas sin modificar las originales. No se asignan cantidades a recetas antiguas que no las tenían.

## Paso previo al despliegue

1. En Firebase `listadelacompr4`, comprueba que las reglas publicadas coinciden con la versión anterior del repositorio. Publica el bloque nuevo de `firestore.rules` para `shopping_users/{uid}/workspaces/cocina` sin cambiar las demás reglas. Se limita a la cuenta verificada propietaria, sin acceso de lista ni borrado.
2. En Authentication, verifica que `gtalex1.github.io` está autorizado y que Google está habilitado con un contacto de soporte autorizado. Mantén Correo electrónico/Contraseña y la configuración de una cuenta por correo. No desactives la protección de enumeración. El frontend no diferencia correo duplicado de alta por correo y no consulta ni expone proveedores al público. Un usuario de Google ya autenticado puede añadir contraseña al mismo UID.
3. Tras desplegar Pages, prueba Google y correo con una cuenta de prueba propia y revisa que el mismo UID recupera sus datos desde otro dispositivo. Nunca se deben usar las recetas o existencias de una cuenta ajena para comprobarlo.

## Comprobaciones

- Lógica: `node --test tests/stock.test.mjs tests/sync.test.mjs` (Node 22+).
- Editor: `node --test tests/editor.test.mjs` con Playwright y Chromium (`CHROME_BIN` opcional).
- UI móvil: sirve la raíz del repositorio en puerto 8762 y ejecuta `node tests/account-ui.cjs` con Playwright y Chromium. Usa un backend simulado.
- Reglas: ejecuta `tests/sync-emulator.test.mjs` con el SDK Node Firebase y un emulador Firestore de pruebas, no con producción.
