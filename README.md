# Secret/Santa — Amigo Invisible DAW

Aplicación web para organizar un amigo invisible con acceso privado por código. Incluye interfaz responsive, panel de administración, algoritmo de asignación sin autoasignaciones y una página privada de revelación.

## Requisitos

- Node.js 18 o superior.
- No necesita instalar dependencias externas.

## Instalación en Windows

1. Descomprime el proyecto.
2. Abre la carpeta `amigo-invisible-daw` en Visual Studio Code.
3. Abre la terminal integrada. No necesitas ejecutar `npm install`, porque el servidor utiliza los módulos incluidos en Node.js.
4. Define una clave de administrador en PowerShell (puedes cambiar el valor):

   ```powershell
   $env:ADMIN_KEY="MiClavePrivada2026"
   ```

5. Inicia el servidor:

   ```bash
   npm start
   ```

6. Abre `http://localhost:3000` en el navegador.

Para entrar al panel, pulsa **Panel admin**. La clave será la que hayas definido en `ADMIN_KEY`.

## Cómo realizar el sorteo

1. Entra en el panel de administración.
2. Introduce el nombre del evento, presupuesto, fecha y participantes (uno por línea).
3. Pulsa **Generar sorteo**.
4. Guarda o imprime las tarjetas privadas que aparecen. Cada tarjeta incluye el nombre de la persona destinataria y un código individual.
5. Entrega cada tarjeta únicamente al participante correspondiente. También puedes copiar su enlace privado y enviárselo de forma individual.
6. Cada participante abre su enlace o introduce su código en la página principal.

**Importante:** los códigos se muestran una sola vez. No cierres el panel ni recargues la página hasta haberlos guardado o repartido.

## Probarlo desde varios dispositivos

En el ordenador que ejecuta Node, consulta su IP local (por ejemplo, con `ipconfig`). Los demás dispositivos conectados a la misma red pueden entrar usando `http://IP-DEL-ORDENADOR:3000`, siempre que el firewall permita la conexión.

Para usarlo fuera de la red local, despliega el proyecto en un hosting que admita Node.js. Configura `ADMIN_KEY` como variable de entorno y utiliza HTTPS. No publiques la clave en el código del navegador.

## Privacidad y límites

- El panel no ofrece un listado de emparejamientos.
- La API pública solo devuelve el resultado asociado al código presentado.
- En el archivo de datos se guardan los códigos como hashes, no en texto plano.
- El administrador recibe los códigos privados para repartirlos, pero la interfaz nunca le presenta las asignaciones.
- **No es un sistema criptográfico que oculte los datos al propietario del servidor:** quien tenga acceso directo al servidor y a `data/store.json` podría inspeccionar los resultados. Para un sorteo de clase, protege el acceso al hosting y no compartas credenciales de administrador.

Los datos se guardan localmente en `data/store.json`. Haz una copia de seguridad si necesitas conservar el evento.

## Reiniciar

Desde el panel se puede eliminar el sorteo actual y crear uno nuevo. Esta acción borra los códigos y las asignaciones existentes.

## Estructura

```text
amigo-invisible-daw/
├── data/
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
└── README.md
```
