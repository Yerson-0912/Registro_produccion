# Registro de producción (Paños y Líquidos)

Aplicación web propia, sin depender de Claude. Cada persona entra con su usuario y contraseña.

- **Trabajadores:** marcan la hora de inicio (no editable), y más tarde la hora de fin con la cantidad producida.
- **Administrador:** dashboard, análisis con IA (opcional), editar/borrar registros, agregar procesos por área y crear usuarios.
- **Tecnología:** Node.js + Express + SQLite (el integrado en Node). Sin paso de compilación.

## 1. Probar en tu computador (VS Code)

1. Instala Node.js 22.13 o superior (https://nodejs.org). Usa el SQLite incluido en Node, no hay que compilar nada.
2. Abre esta carpeta en VS Code y, en la terminal (`Ctrl+ñ`), ejecuta:
   ```
   npm install
   ```
3. Copia `.env.example` como `.env` y configura un `JWT_SECRET` aleatorio, `ADMIN_USER` y `ADMIN_PASSWORD` (mínimo 6 caracteres).
4. Ejecuta:
   ```
   npm start
   ```
5. Abre http://localhost:3000 y entra con el administrador del `.env`.
6. En la pestaña **Usuarios** crea a los trabajadores y entrégales su usuario y contraseña.
7. **Eliminar usuario** desactiva el acceso, pero conserva sus registros históricos; luego se puede reactivar.

El administrador inicial solo se crea cuando la base de datos está vacía. Si luego cambias `ADMIN_PASSWORD` en `.env`, no cambia nada: usa "Nueva clave" en la pestaña Usuarios.

## 2. Análisis con IA (opcional)

El análisis con IA detecta la primera clave disponible según el orden de `AI_PROVIDERS` en `.env`. Se admiten Anthropic, Groq, Gemini, Mistral, OpenRouter, Cloudflare Workers AI, Zhipu y Hugging Face. Configura la variable de clave correspondiente (Cloudflare requiere también `CLOUDFLARE_ACCOUNT_ID`) y reinicia el servidor. Las claves quedan solo en el servidor; cada proveedor puede cobrar por uso.

## 3. Publicarla para que todos entren con un enlace

Necesitas un hosting que ejecute Node.js y tenga un **disco persistente** para la base de datos (si no, se pierden los datos en cada reinicio). Opciones: Render, Railway, Fly.io o un VPS.

Ejemplo con Render:
1. Sube esta carpeta a un repositorio de GitHub (el `.gitignore` ya excluye `.env`, `data` y `node_modules`).
2. En Render: **New → Web Service**, conecta el repositorio.
   - Build command: `npm install`
   - Start command: `npm start`
3. En **Environment** agrega `NODE_VERSION=22` y además: `NODE_ENV=production`, `JWT_SECRET`, `ADMIN_USER`, `ADMIN_PASSWORD`, `TZ=America/Bogota`, `DATA_DIR=/var/data` y, si quieres IA, la variable de clave del proveedor elegido.
4. En **Disks** agrega un disco montado en `/var/data`.
5. Render te da un enlace `https://tu-app.onrender.com`. Compártelo con tus trabajadores.

Usa siempre HTTPS (los hostings anteriores lo incluyen) porque se envían contraseñas.

## 4. Copias de seguridad

Todos los datos están en un solo archivo: `data/produccion.db` (o `DATA_DIR`). Cópialo periódicamente. También puedes descargar un CSV desde el Dashboard.

## 5. Personalizar

- **Áreas:** están en `server.js` (constante `AREAS`) y en `public/app.js` (lista de la pestaña Procesos).
- **Procesos iniciales:** en `server.js`, sección de semillas; luego se administran desde la app.
- **Zona horaria:** variable `TZ`.
- **Límites:** 10 intentos de login fallidos bloquean la IP 10 segundos.

## Estructura

```
server.js          API y base de datos
public/index.html  página
public/app.js      interfaz
public/style.css   estilos
.env.example       variables de entorno
```
