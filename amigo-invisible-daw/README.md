# Secret/Santa — Amigo Invisible DAW

Aplicación web para organizar un amigo invisible de clase con una interfaz tecnológica, panel de administración, sorteo automático, acceso privado mediante código y descarga de tarjetas PDF con un QR único por participante.

## Qué hace

- El administrador crea un único sorteo activo con nombre, fecha, presupuesto y participantes.
- El algoritmo genera un ciclo aleatorio: nadie se asigna a sí mismo y cada participante recibe exactamente a una persona.
- Cada participante obtiene un código aleatorio de 10 caracteres.
- El servidor guarda en PostgreSQL el hash SHA-256 del código y el identificador de la persona asignada; nunca guarda el código en texto plano.
- Tras crear el sorteo, el panel permite descargar un PDF A4 con 8 tarjetas por página (2 columnas × 4 filas), siguiendo el estilo del PDF de referencia.
- Cada tarjeta incluye el nombre de quien debe recibirla, su código, un enlace y un QR que abre directamente la página privada de revelación.
- La página de revelación solo devuelve el resultado asociado al código presentado.

## Despliegue en Render (sin usar la terminal del ordenador)

### 1. Subir el proyecto a GitHub

Sube el contenido de esta carpeta al repositorio de GitHub, no el ZIP como archivo único. `package.json` debe quedar en la raíz del repositorio.

### 2. Crear Render PostgreSQL

1. En Render, crea un recurso **New + → PostgreSQL**.
2. Usa el plan **Free**.
3. Elige la misma región que el Web Service. En la configuración que se empezó para este proyecto se seleccionó **Virginia (US East)**.
4. Crea la base de datos y abre su página cuando termine.
5. En **Connect**, copia la **Internal Database URL**. No compartas esa URL: incluye usuario y contraseña.

### 3. Conectar la base de datos al Web Service

En Render, abre el Web Service y ve a **Environment → Environment Variables**. Añade:

| Key | Value |
|---|---|
| `DATABASE_URL` | La Internal Database URL que copiaste de PostgreSQL |
| `ADMIN_KEY` | Una clave larga y privada, de al menos 12 caracteres |
| `APP_URL` | Opcional. La URL pública del servicio, por ejemplo `https://amigo-invisible-daw.onrender.com` |

No añadas comillas alrededor de los valores. No pongas las contraseñas en GitHub ni en archivos públicos.

La aplicación crea automáticamente las tablas `events` y `participants` al arrancar. No necesitas abrir SQL Editor ni ejecutar consultas manualmente.

### 4. Configurar el despliegue

En la configuración del Web Service:

- **Runtime / Language:** Node
- **Branch:** `main` (o la rama que realmente uses)
- **Root Directory:** vacío si `package.json` está en la raíz del repositorio
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Instance Type:** Free

Guarda las variables y lanza **Manual Deploy → Deploy latest commit** (o deja que Render despliegue automáticamente al conectar GitHub).

### 5. Comprobar la conexión

Abre `https://TU-SERVICIO.onrender.com/api/health`. Debe responder con `ok: true` y `database: "connected"`.

Después abre `https://TU-SERVICIO.onrender.com/admin.html` e inicia sesión con el valor que pusiste en `ADMIN_KEY`.

## Crear y repartir las tarjetas QR

1. Entra en el panel de administración.
2. Introduce el nombre del evento, presupuesto, fecha y participantes (uno por línea).
3. Pulsa **Generar sorteo** una sola vez.
4. Pulsa **Descargar PDF con QR**. El PDF se descargará en tu dispositivo.
5. Imprime el PDF y recorta las tarjetas por sus bordes discontinuos.
6. Entrega cada tarjeta únicamente al alumno cuyo nombre figura en `ENTREGAR A`.
7. Al escanear el QR con la cámara del móvil, se abrirá directamente `reveal.html` y aparecerá el nombre que le ha tocado.

**Muy importante:** descarga el PDF inmediatamente después del sorteo. Los códigos en texto plano solo se devuelven una vez, en la respuesta del sorteo, y se mantienen temporalmente en la sesión del panel para generar el PDF. Si recargas o cierras esa página antes de descargarlo, no se pueden recuperar desde la base de datos. En ese caso, el administrador debe eliminar el sorteo y crear uno nuevo.

El PDF completo contiene los códigos de toda la clase. Guárdalo de forma privada y reparte cada tarjeta por separado; no publiques el PDF entero en el grupo.

## Base de datos y privacidad

- PostgreSQL es la fuente persistente de datos; no se usa un archivo JSON ni SQLite en el disco efímero del servidor.
- Los códigos se guardan como hashes SHA-256.
- El endpoint de administración está protegido con `ADMIN_KEY`.
- La API pública de revelación solo devuelve el nombre asignado al código presentado.
- El panel no muestra el listado de emparejamientos.
- El administrador del hosting o quien tenga acceso directo a la base de datos podría inspeccionar los emparejamientos. La aplicación no ofrece cifrado extremo a extremo frente al propietario del servidor.
- El PDF contiene todos los códigos privados; debe custodiarse y repartirse individualmente.

## Limitaciones del plan gratuito de Render

Render indica que las bases de datos PostgreSQL gratuitas caducan a los 30 días de su creación; después existe un periodo de gracia de 14 días para actualizar el plan antes de que se eliminen. El servicio web gratuito también puede apagarse tras 15 minutos sin tráfico. Es adecuado para pruebas y un intercambio de clase de corta duración, pero no para conservar el proyecto indefinidamente. Consulta las condiciones vigentes antes de depender de él.

## Desarrollo local (opcional)

Requiere Node.js 18 o superior y una instancia PostgreSQL accesible. Copia `.env.example` a `.env` y rellena `DATABASE_URL` y `ADMIN_KEY`; el proyecto no carga automáticamente `.env`, por lo que las variables deben estar definidas en el entorno del proceso. Después ejecuta `npm install` y `npm start`.

## Estructura

```text
amigo-invisible-daw/
├── public/
│   ├── css/style.css
│   ├── js/home.js
│   ├── js/admin.js
│   ├── js/reveal.js
│   ├── index.html
│   ├── admin.html
│   └── reveal.html
├── server.js
├── package.json
├── .env.example
└── README.md
```
