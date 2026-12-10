# Aldentista

Sistema de gestión clínica dental desarrollado con Node.js, Express, EJS y MySQL.

## Requisitos previos
- Node.js
- MySQL Server
- Visual Studio Code

## Pasos para iniciar tu página

1. **Explorador de archivos**
   Abre una carpeta llamada `proyecto final` y, dentro de esta, otra llamada `Gestión Aldentista`.

2. **Abrir la carpeta en Visual Studio Code**
   Abre Visual Studio Code, selecciona **New window** (o **Abrir carpeta**) y elige la carpeta `Gestión Aldentista`. Esto es importante porque ahí es donde estarán y se crearán los archivos del proyecto.

3. **Instalar dependencias**
   Abre una terminal en la carpeta `Gestión Aldentista` y ejecuta:
   `npm install`

4. **Crear la base de datos**
   Abre MySQL y ejecuta el script `.sql` que se encuentra dentro de la carpeta `database/` para crear las tablas y los datos iniciales.

5. **Configurar variables de entorno**
   Copia el archivo `.env.example`, renómbralo a `.env` y coloca tu usuario, contraseña y nombre de base de datos de MySQL, además de la clave de sesión.

6. **Iniciar el servidor**
   En la terminal, dentro de la carpeta del proyecto, ejecuta:
   `node server.js`

7. **Abre tu navegador y entra a**
   `http://localhost:3000`

8. **Usuarios de prueba**
   - **Administrador (`alnipis`):** `alnipis26@gmail.com` / Contraseña: `Lila2026`
   - **Paciente 1:** `marisol@gmail.com` / Contraseña: `Marisol2026`
   - **Paciente 2:** `valeria@gmail.com` / Contraseña: `Valeria2026`
   - **Dentista:** `carolina@gmail.com` / Contraseña: `Carolina2026`

**Nota**
No olvides que cada vez que hacemos un cambio tenemos que aplicar **Control + S**. El puntito blanco en la ventana del archivo desaparecerá, eso significa que tu archivo está guardado. Después de cada cambio en el servidor. reinícialo con **Control C** y luego ejecuta **Node server.js** en la terminal para que se reflejen los cambios en la página. 
