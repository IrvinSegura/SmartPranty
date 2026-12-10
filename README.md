<div align="center">

# Smart Pantry

**La despensa de tu casa en el teléfono: qué tienes, qué está por caducar y qué puedes cocinar hoy con eso.**

App para hogares mexicanos que se comparte con toda la familia. Capturas la compra con una foto del ticket, dictando o
escaneando códigos de barras; la app calcula cuándo caduca cada cosa según dónde la guardas, te avisa a tiempo y te
propone recetas y un menú de la semana que usan primero lo que está por echarse a perder.

[![CI](https://github.com/IrvinSegura/SmartPranty/actions/workflows/ci.yml/badge.svg)](https://github.com/IrvinSegura/SmartPranty/actions/workflows/ci.yml)
![Expo 58](https://img.shields.io/badge/Expo-58-000020?logo=expo&logoColor=white)
![React Native](https://img.shields.io/badge/React%20Native-0.88-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-API%20REST-009688?logo=fastapi&logoColor=white)
![SQLAlchemy 2 + Alembic](https://img.shields.io/badge/SQLAlchemy%202-Alembic-D71F00?logo=sqlalchemy&logoColor=white)
![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Claude](https://img.shields.io/badge/Claude-API-D97757?logo=anthropic&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker-Compose%20%2B%20Caddy-2496ED?logo=docker&logoColor=white)

[La app en imágenes](#la-app-en-imágenes) ·
[Funcionalidades](#funcionalidades) ·
[Inicio rápido](#inicio-rápido) ·
[Arquitectura](#arquitectura) ·
[Seguridad](#seguridad) ·
[Pruebas](#pruebas) ·
[Despliegue](#despliegue)

<br>

<img src="docs/screenshots/pantry.png" alt="La despensa de Casa López: 18 productos, 5 requieren atención, la tarjeta 'Este mes rescataste $220' y la espinaca que caduca hoy" width="260">
&nbsp;&nbsp;
<img src="docs/screenshots/recipes.png" alt="¿Qué cocino hoy?: guacamole como mejor opción porque rescata el aguacate y el jitomate, y sincronizadas con el ingrediente que falta" width="260">
&nbsp;&nbsp;
<img src="docs/screenshots/meal-plan.png" alt="Menú de la semana armado con lo que está por caducar, con el botón para agregar los faltantes a la lista" width="260">

<sub>La despensa, las recetas que rescatan lo que está por caducar y el menú de la semana de un hogar de demostración.</sub>

</div>

---

## Tabla de contenido

- [Resumen](#resumen)
- [La app en imágenes](#la-app-en-imágenes)
- [Funcionalidades](#funcionalidades)
  - [Despensa y caducidad](#despensa-y-caducidad)
  - [Captura de la compra](#captura-de-la-compra)
  - [Recetas y menú de la semana](#recetas-y-menú-de-la-semana)
  - [Lista de compras](#lista-de-compras)
  - [Hogar compartido](#hogar-compartido)
  - [Sin conexión](#sin-conexión)
- [Stack tecnológico](#stack-tecnológico)
- [Inicio rápido](#inicio-rápido)
- [Arquitectura](#arquitectura)
- [Decisiones técnicas](#decisiones-técnicas)
- [Seguridad](#seguridad)
- [API](#api)
- [Pruebas](#pruebas)
- [Despliegue](#despliegue)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Roadmap](#roadmap)

## Resumen

| | |
|---|---|
| **Problema** | En casa se compra de más, nadie recuerda qué hay en el refri y la comida se echa a perder antes de usarse. Las apps de inventario piden capturar todo a mano y nadie lo sostiene más de una semana. |
| **Solución** | Capturar la compra en segundos (foto del ticket, voz o código de barras), estimar la caducidad de cada cosa según dónde se guarda y responder todos los días tres preguntas: **qué tengo, qué está por caducar y qué puedo cocinar hoy con eso**. |
| **Para quién** | Familias, parejas y roomies que comparten la cocina: todos ven la misma despensa, la misma lista y el mismo menú, y saben quién agregó o usó qué. |
| **Cómo se usa** | App móvil para Android y iOS con Expo, que también corre en el navegador con un diseño para pantallas anchas. El backend es una API en FastAPI con PostgreSQL, y la captura con IA usa la API de Claude. |

> [!NOTE]
> Las capturas usan datos de demostración: un hogar ficticio ("Casa López") con dos personas inventadas. Los
> productos, caducidades, recetas, ahorro y actividad sí son reales: salen de la API corriendo sobre esos datos.

## La app en imágenes

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/pantry.png" alt="Despensa: filtros por refrigerador, congelador y alacena, ahorro del mes y los productos que requieren atención primero"></td>
    <td width="33%"><img src="docs/screenshots/capture.png" alt="Agregar: foto del ticket con IA, escanear códigos de barras, subir imagen del ticket y dictar o escribir"></td>
    <td width="33%"><img src="docs/screenshots/recipes.png" alt="Qué cocino hoy: recetas ordenadas por lo que rescatan, cuántos ingredientes tienes, qué te falta y el botón Ver receta"></td>
  </tr>
  <tr>
    <td align="center"><b>Despensa</b>: lo que caduca primero, arriba</td>
    <td align="center"><b>Agregar</b>: ticket, código de barras o voz</td>
    <td align="center"><b>¿Qué cocino hoy?</b> con lo que está por caducar</td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/screenshots/meal-plan.png" alt="Menú de la semana: un día por receta, los ingredientes que rescata y los que faltan, con opción de ver o cambiar la receta"></td>
    <td width="33%"><img src="docs/screenshots/shopping.png" alt="Compras: artículos por comprar, uno agregado desde una receta, y la leche ya en el carrito"></td>
    <td width="33%"><img src="docs/screenshots/activity.png" alt="Actividad del hogar: quién agregó, usó, desechó o marcó qué"></td>
  </tr>
  <tr>
    <td align="center"><b>Menú de la semana</b>: sin repetir y sin contar dos veces</td>
    <td align="center"><b>Compras</b>: compartida y con su origen</td>
    <td align="center"><b>Actividad</b>: quién hizo qué en casa</td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/pantry-edit.png" alt="Editar producto: nombre, cuánto queda, unidad y lugar; al pasar la espinaca al congelador la caducidad se estima en 90 días" width="300"></td>
    <td width="50%" align="center"><img src="docs/screenshots/recipe-detail.png" alt="La receta de sincronizadas: cada ingrediente marcado como en tu despensa, por caducar o te falta, el botón para agregar el faltante y los pasos" width="300"></td>
  </tr>
  <tr>
    <td align="center"><b>Editar producto</b>: al cambiarlo de lugar, la fecha se recalcula</td>
    <td align="center"><b>La receta completa</b>: cada ingrediente contra tu despensa</td>
  </tr>
</table>

<details>
<summary><b>Más capturas</b>: versión web en pantalla ancha, hogar y modo oscuro</summary>

<br>

<img src="docs/screenshots/desktop-pantry.png" alt="La despensa en el navegador: menú lateral y productos en tres columnas">

<sub><b>En la computadora</b>: desde 900 px las pestañas se vuelven un menú lateral y las listas usan 2 o 3 columnas.</sub>

<img src="docs/screenshots/desktop-recipes.png" alt="Las recetas sugeridas en el navegador, en tres columnas">

<sub><b>Recetas en pantalla ancha</b>: cada tarjeta dice qué rescata y qué falta, agrega los faltantes a la lista con un clic y abre la receta completa.</sub>

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/household.png" alt="Hogar: invitar a la familia con un código, miembros con su rol y la cuenta" width="300"></td>
    <td width="50%" align="center"><img src="docs/screenshots/pantry-dark.png" alt="La despensa en modo oscuro" width="300"></td>
  </tr>
  <tr>
    <td align="center"><b>Hogar</b>: códigos de invitación y miembros</td>
    <td align="center"><b>Modo oscuro</b>: sigue el tema del dispositivo</td>
  </tr>
</table>

</details>

## Funcionalidades

### Despensa y caducidad

- **La caducidad se estima según dónde se guarda.** Cada ingrediente del catálogo tiene días de vida en refrigerador, congelador y alacena; mover el pollo del refri al congelador recalcula su fecha.
- **Lo urgente primero.** La despensa separa lo que "requiere atención" (caduca hoy o en los próximos días) de lo que está en buen estado, con filtros por lugar y contadores de caducados, por caducar y frescos.
- **Usar o tirar, con un toque.** Marcar algo como usado o desechado alimenta las estadísticas del mes.
- **Corregir sin borrar.** Al tocar un producto se abre su ficha para cambiar el nombre, cuánto queda, la unidad, el lugar o la caducidad; si solo cambias el lugar, la fecha se recalcula sola. Funciona también sin conexión.
- **"Este mes rescataste $220".** Lo que se usa con 3 días o menos de vida (o ya caducado) cuenta como rescatado y lo que se tira como desperdiciado, valuado con un precio de referencia por unidad.
- **Cantidades realistas.** Lo contable va por piezas; lo demás puede ir por nivel (lleno, a la mitad, poco), porque nadie pesa el queso.
- **Un recordatorio al día, no un aviso por producto.** La app programa notificaciones locales para los próximos 7 días, solo los días que hay algo por caducar, a la hora que elijas. Al tocarla se abren las recetas.

### Captura de la compra

- **Foto del ticket con IA.** Claude lee el ticket (incluidas las abreviaturas del súper) y devuelve borradores con producto, cantidad y unidad. La foto se reduce en el teléfono antes de subirla, y también se puede subir desde el navegador.
- **Dictar o escribir.** "Compré un kilo de jitomate, dos litros de leche y bolillos": el reconocimiento de voz corre en el teléfono en español de México, y solo el texto llega al servidor.
- **Códigos de barras uno tras otro.** El escáner continuo usa primero la memoria del hogar y luego Open Food Facts; un código desconocido se pregunta una sola vez.
- **Nada se guarda sin revisar.** Todo lo capturado llega a una pantalla de revisión rápida donde se ajusta el lugar y la caducidad antes de guardar.

### Recetas y menú de la semana

- **¿Qué cocino hoy?** Recetas mexicanas curadas, ordenadas por cuánto rescatan de lo que caduca en 0 a 3 días, cuántos ingredientes faltan (máximo 2) y qué tan rápidas son. Sal, aceite y ajo se dan por hechos.
- **Menú de 7 días que simula la despensa.** Cada día elige la receta que rescata más de lo que caduca para ese día y descuenta lo que usó (con conversión de unidades), así el día siguiente no cuenta dos veces la misma comida. No repite recetas en 3 días y se puede cambiar la receta de cualquier día.
- **La receta completa.** "Ver receta" (también desde cualquier día del menú) muestra porciones, pasos y cada ingrediente contra tu despensa: por caducar, en tu despensa, siempre en casa o te falta.
- **Faltantes a la lista.** Un botón agrega solo lo que falta y no está ya en la lista de compras.

### Lista de compras

- **Compartida por todo el hogar**, con el origen de cada artículo (manual, básico, receta o menú).
- **Marcar conforme se toma** y, al terminar, pasar lo comprado a la despensa con su caducidad calculada.
- **Lo escrito a mano también se reconoce.** Un artículo como "leche" se vincula al ingrediente del catálogo (solo por nombre o sinónimo exacto), así llega al refrigerador con la vida útil de la leche; "leche de almendra" no se confunde con leche.
- **Aviso cuando alguien más la cambia.** Una tarea en segundo plano revisa cada ~15 minutos y notifica cuando otra persona agregó algo a la lista.

### Hogar compartido

- **Cuentas con correo y contraseña** y uno o varios hogares por persona.
- **Invitaciones con código corto** (`K7PQ-9XMA`) que se comparte por chat; vale para toda la familia durante 72 horas.
- **Historial del hogar**: quién agregó, usó, desechó, compró o armó el menú, con un contador de pendientes por ver en la pestaña Hogar.

### Sin conexión

- **Leer desde caché, escribir a una bandeja de salida.** La despensa y la lista se guardan en el dispositivo y se muestran con un aviso "Sin conexión". Los cambios (usar, desechar o editar un producto; marcar o agregar a la lista) se ven al instante, se envían en orden al volver la señal y el servidor siempre gana si algo cambió mientras tanto.
- **La sesión también se guarda**, así la app abre con la cuenta iniciada aunque no haya internet.

## Stack tecnológico

| Capa | Tecnología |
| --- | --- |
| App móvil y web | Expo 58, React Native 0.88, React 19, TypeScript 6, Expo Router |
| Funciones nativas | expo-camera (códigos de barras), expo-speech-recognition (dictado), expo-image-manipulator (reduce la foto del ticket), expo-notifications, expo-background-task, expo-secure-store |
| API | Python 3.12+, FastAPI, Pydantic |
| Datos | PostgreSQL 17, SQLAlchemy 2, Alembic |
| IA | API de Claude (`anthropic` SDK, salidas estructuradas) para tickets y texto dictado |
| Productos | Open Food Facts para códigos de barras |
| Despliegue | Docker Compose con Caddy (HTTPS automático) y EAS Build para Android |
| Calidad | pytest, Jest (`jest-expo`), `tsc`, ESLint, `alembic check` y GitHub Actions |

## Inicio rápido

### Un clic (PyCharm)

Las configuraciones de ejecución compartidas están en `.run/`. Elige **Smart Pantry (todo)** y presiona ▶: prepara la
base de datos (`scripts/dev-setup.ps1`: `.env`, Postgres, migraciones y datos semilla), levanta la API en el puerto
8000 y abre el servidor de Expo en una terminal (presiona `a` para el emulador de Android). **Backend tests** corre
pytest y 🐞 en **Backend (API)** depura la API.

### Paso a paso

**1. Base de datos**

```bash
docker compose up -d                # PostgreSQL en 127.0.0.1:5433
```

**2. API**

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate              # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
copy .env.example .env              # cp en macOS/Linux; pon ANTHROPIC_API_KEY para la captura con IA
alembic upgrade head
python -m app.seed.load             # catálogo de ingredientes y recetas
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Abre http://127.0.0.1:8000/docs para probar cada endpoint.

**3. App**

```bash
cd mobile
npm install
copy .env.example .env              # EXPO_PUBLIC_API_URL
npm run android                     # o escanea el código QR con Expo Go
npm run web                         # la misma app en el navegador
```

El dictado usa el reconocedor de voz del teléfono (`expo-speech-recognition`), un módulo nativo que Expo Go no
incluye; ahí la app usa el micrófono del teclado. Para dictar dentro de la app, haz un development build una vez:
`npx expo run:android` o `npx eas-cli@latest build --profile development`. En web usa la Web Speech API del navegador.

## Arquitectura

**Monolito modular, no microservicios.** Un solo backend dividido en módulos con límites claros: los microservicios
agregarían costo de despliegue, red y consistencia de datos sin ningún beneficio a esta escala. Si un módulo necesita
escalar por su cuenta (lo más probable es `capture`, por la carga de IA), se puede extraer porque solo habla con los
demás a través de sus servicios.

```mermaid
flowchart LR
    App["App Expo<br/>Android · iOS · web"] -->|HTTPS + token| Caddy
    Caddy --> API["API FastAPI"]
    API --> DB[("PostgreSQL 17")]
    API -->|tickets y texto| Claude["API de Claude"]
    API -->|códigos de barras| OFF["Open Food Facts"]
    App -.->|caché y bandeja de salida| Local[("Dispositivo")]
```

| Módulo | Responsabilidad |
| --- | --- |
| `auth` | Registro, inicio de sesión, sesiones con token opaco y límite de intentos |
| `households` | Hogares, miembros, roles e invitaciones |
| `catalog` | Ingredientes canónicos, sinónimos regionales, vida útil por lugar y conversión de unidades |
| `pantry` | Inventario, reglas de caducidad, usado o desechado, resumen diario y estadísticas |
| `capture` | Texto, voz y foto del ticket → borradores revisables (Claude) |
| `barcodes` | Código escaneado → borrador (memoria del hogar, luego Open Food Facts) |
| `recipes` | Recetas curadas y ranking de "rescate" |
| `shopping` | Lista de compras, faltantes de recetas y paso de lo comprado a la despensa |
| `activity` | Historial del hogar: quién agregó, usó o compró qué |
| `planner` | Menú semanal que usa primero lo que caduca |

## Decisiones técnicas

- **El catálogo es el núcleo.** Tickets, voz, recetas y lista de compras se traducen al mismo ingrediente canónico (con sinónimos regionales y abreviaturas de ticket), y eso hace confiable el cruce entre módulos.
- **La captura nunca guarda directo.** Claude devuelve borradores y la persona los revisa en una sola pantalla.
- **El dictado corre en el teléfono.** La voz se vuelve texto con el reconocedor del sistema en `es-MX`, en el dispositivo cuando el modelo de español está instalado. Algunas palabras regionales (jitomate, bolillo, queso Oaxaca…) van como pistas para reconocerlas mejor.
- **Códigos de barras: primero la memoria del hogar.** A Open Food Facts solo se le manda el código y sus respuestas se guardan en memoria. Lo que el hogar revisa y guarda se recuerda solo para ese hogar, así el siguiente escaneo es instantáneo; los códigos nunca se comparten entre hogares. Con `OPEN_FOOD_FACTS_URL=` vacío todo queda local.
- **La actividad se escribe en la misma transacción que el cambio**, así el historial nunca contradice los datos.
- **Recordatorios locales, sin servidor de push.** La app pregunta qué dirá el resumen cada uno de los próximos 7 días y programa una notificación local por día; se resincroniza al abrir la app y se borra todo al cerrar sesión.
- **Offline: el servidor gana.** Los artículos nuevos reciben su id en el teléfono, así un envío repetido tras perder la respuesta no los duplica; un cambio que el servidor rechaza (alguien ya lo usó) se descarta y se avisa.
- **Las fechas siguen el día del teléfono.** La app manda `X-Local-Date: YYYY-MM-DD`, así "caduca hoy" y los resúmenes respetan la zona horaria de la persona; un valor a más de un día de la fecha UTC se ignora.
- **Recetas curadas, no generadas.** Un recetario fijo y probado da resultados confiables y no cuesta una llamada al modelo por consulta.

## Seguridad

- **Sesiones con token opaco, no JWT.** Solo se guarda su SHA-256 y cerrar sesión borra la fila, así surte efecto al momento. Las contraseñas usan scrypt de la librería estándar. En el teléfono el token vive en el Keychain/Keystore (`expo-secure-store`).
- **Sin fugas entre hogares.** Las rutas de un hogar, y los artículos por id, responden **404** a quien no es miembro, así no se pueden sondear ids de otros hogares. Incluso el catálogo y el detalle de una receta piden sesión.
- **Límite de intentos de inicio de sesión.** 5 fallos por correo e IP, 20 por IP o 50 por correo desde cualquier IP, en 15 minutos, responden `429` con `Retry-After`; el registro permite 10 cuentas por IP por hora y canjear códigos de invitación, 10 intentos por persona y 30 por IP cada 15 minutos. Cada intento se guarda antes de revisar la contraseña (también cuentan las peticiones en paralelo) y vive en la base, así el límite sobrevive reinicios y varios workers.
- **La IA tiene tope.** Cada captura es una llamada pagada: hay un máximo por persona y por hogar al día, y de capturas corriendo a la vez (en total, por persona y por IP). Si el servicio de IA rechaza la llamada con un error, no cuenta contra el límite diario.
- **Invitaciones que se pueden revocar.** Crear un código nuevo cancela el anterior, y también quitar a un miembro. El último miembro no puede salir, así los datos nunca quedan huérfanos.
- **Producción no arranca con valores de desarrollo.** Con `ENVIRONMENT=production` la API se niega a arrancar con `CORS_ORIGINS=["*"]` o la contraseña de base de desarrollo, y oculta `/docs`.
- **Solo Caddy publica puertos.** La API y PostgreSQL solo se alcanzan dentro de la red de Compose, por eso la API puede confiar en `X-Forwarded-For` para el límite de intentos.

## API

Todas las rutas, salvo `/auth/register`, `/auth/login` y `/health`, necesitan
`Authorization: Bearer <token>`.

| Pantalla | Endpoints |
|---|---|
| Inicio de sesión | `POST /auth/register` · `POST /auth/login` (ambos devuelven `{token, user}`) · `POST /auth/logout` · `GET /auth/me` |
| Hogar | `GET /households` · `POST /households` · `GET /households/{id}/members` · `DELETE /households/{id}/members/{member_id}` · `POST /households/{id}/invitations` · `POST /invitations/accept` |
| Despensa | `GET /households/{id}/pantry?location=fridge` · `PATCH /pantry/{id}` (nombre, cantidad, unidad, ubicación, caducidad; 409 si ya se usó) · `POST /pantry/{id}/consume` |
| Captura | `POST /households/{id}/capture/text` · `POST /households/{id}/capture/receipt` · `POST /households/{id}/pantry` · `GET /catalog/search?q=` |
| Código de barras | `GET /households/{id}/barcodes/{code}` (404 = desconocido; se vuelve a llamar con `?name=` cuando la persona dice qué es) |
| Estadísticas | `GET /households/{id}/pantry/stats?month=YYYY-MM` (rescatado y desechado del mes, con valor estimado en MXN) |
| Qué cocinar | `GET /households/{id}/recipes/suggestions?max_prep_minutes=20` · `GET /households/{id}/recipes/{recipe_id}` (ingredientes contra la despensa) |
| Lista de compras | `GET/POST /households/{id}/shopping-list` · `POST .../from-recipe/{recipe_id}` · `PATCH /shopping-list/{id}` · `POST .../checkout` |
| Actividad | `GET /households/{id}/activity?limit=&before=&after=` (con `unread_count`) · `POST /households/{id}/activity/seen` |
| Menú semanal | `GET/POST/DELETE /households/{id}/meal-plan` · `POST .../meal-plan/days/{day}/swap` · `POST .../meal-plan/shopping-list` |
| Avisos | `GET /households/{id}/pantry/digest` (un resumen al día) · `GET /households/{id}/pantry/digests?days=7` (lo que dirá cada día) |

## Pruebas

```bash
cd backend
pytest                              # unitarias y de flujo de la API

cd mobile
npm test                            # Jest: la cola sin conexión y los cambios pendientes
```

Las del backend corren contra SQLite en memoria y un cliente falso de Claude, así no necesitan red ni llave de API.
Cubren el flujo completo de la API, autenticación y límite de intentos, aislamiento entre hogares, caducidad, el
ranking de recetas, el menú semanal, códigos de barras, estadísticas, actividad y la configuración de producción.

Las de la app usan `jest-expo` con un servidor falso y el almacenamiento del teléfono en memoria. Cubren el orden de
envío, qué fallos se reintentan y cuáles se descartan, la fecha del día en que se hizo cada cambio, lo que se guarda
entre sesiones y cómo se ven los cambios pendientes (incluida la fecha estimada al mover un producto sin conexión).

El CI (`.github/workflows/ci.yml`) corre en cada push a `main` y en cada pull request:

| Trabajo | Qué revisa |
| --- | --- |
| Backend | pytest, migraciones desde un PostgreSQL vacío, `alembic check` (modelos y migraciones deben coincidir) y la carga de semilla dos veces |
| Mobile | `tsc --noEmit`, `expo lint` y Jest |
| API image | Construye la imagen Docker de la API |

## Despliegue

### API (un servidor con Docker)

Apunta un dominio al servidor (por ejemplo `api.pantry.example.com`), abre los puertos 80 y 443 y:

```bash
cd deploy
cp .env.example .env                # API_DOMAIN, POSTGRES_PASSWORD, ANTHROPIC_API_KEY
docker compose up -d --build
curl https://api.pantry.example.com/health   # {"status":"ok","database":"ok"}
```

Caddy obtiene el certificado HTTPS por su cuenta. El contenedor de la API aplica migraciones y semilla cada vez que
arranca (`RUN_MIGRATIONS=0` lo salta). `/health` responde `503` cuando la base no contesta.

Cada captura con IA es una llamada pagada: `CAPTURE_MAX_PER_USER_PER_DAY` y `CAPTURE_MAX_PER_HOUSEHOLD_PER_DAY` la
limitan por día, y `CAPTURE_MAX_IN_FLIGHT*` cuántas corren a la vez (en total, por usuario y por IP). Todos se
cuentan en la base, así que valen para el servicio completo sin importar cuántos procesos tenga `WEB_CONCURRENCY`.

### App Android (EAS Build)

```bash
cd mobile
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://api.pantry.example.com --environment preview --visibility plaintext
npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://api.pantry.example.com --environment production --visibility plaintext
npx eas-cli@latest build --platform android --profile preview      # APK para instalar directo
npx eas-cli@latest build --platform android --profile production   # app bundle para Google Play
```

Los builds de preview y de tienda nunca adivinan el servidor: sin `EXPO_PUBLIC_API_URL` dicen que la dirección no está
configurada. Cambia `android.package` / `ios.bundleIdentifier` en `app.json` (`com.smartpantry.app`) por el tuyo antes
de la primera subida a la tienda; después ya no se puede cambiar.

### Actualizar desde el MVP

Los hogares creados antes del inicio de sesión no tienen miembros. Después de crear tu cuenta, reclámalos:

```bash
cd backend
python -m app.modules.households.claim_orphans tu@correo.com
```

## Estructura del repositorio

```
smart-pantry/
├── docker-compose.yml          # PostgreSQL en 127.0.0.1:5433 (desarrollo)
├── deploy/                     # producción: Compose (PostgreSQL + API + Caddy), Caddyfile, .env.example
├── .github/workflows/ci.yml    # pruebas, migraciones, tipos, lint e imagen
├── docs/screenshots/           # capturas de este README
├── scripts/                    # dev-setup.ps1 y dev-mobile.ps1
├── backend/
│   ├── Dockerfile              # imagen de producción (migraciones + semilla al arrancar)
│   ├── app/
│   │   ├── main.py             # app FastAPI, routers, CORS
│   │   ├── core/               # configuración, motor y sesión de la base
│   │   ├── modules/            # auth, households, catalog, pantry, capture, barcodes,
│   │   │                       # recipes, shopping, activity, planner
│   │   └── seed/               # catalog.json, recipes.json y cargador idempotente
│   ├── migrations/             # Alembic
│   └── tests/
└── mobile/
    ├── eas.json                # builds de Android: preview (APK) y producción (tienda)
    └── src/
        ├── app/                # 5 pestañas: despensa, agregar, cocinar, compras, hogar
        ├── components/         # UI, pestañas (menú lateral en pantallas anchas), menú, actividad
        ├── hooks/              # tema, breakpoints (1 a 3 columnas según el ancho) y botón atrás del navegador
        └── lib/                # cliente de la API, tipos, sesión, caché offline y bandeja de salida
```

