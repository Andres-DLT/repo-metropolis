# Repo Metropolis

**[Recorrer la ciudad de ejemplo](https://andres-dlt.github.io/repo-metropolis/)** · [Ficha en el portafolio](https://andres-dlt.github.io/?lang=es&q=repo-metropolis) · [English guide](README.en.md)

Sigue un puente entre edificios y abre los archivos correspondientes. Los edificios representan archivos y los puentes muestran dependencias. El mapa permite localizar un grupo de módulos relacionados antes de decidir en qué orden leerlos.

[Código](#guía-del-código) · [Inicio local](#ejecutar-y-validar) · [Cómo leer el mapa](#cómo-leer-el-mapa) · [Arquitectura en el navegador](#arquitectura-en-el-navegador)

[Datos de ejemplo](data/showcase.json) · [Pruebas](test/metropolis.test.mjs)

**¿Por dónde empezar a leer un repositorio desconocido?** Repo Metropolis convierte la estructura de un proyecto de GitHub en una ciudad navegable. Ayuda a quienes se incorporan a un equipo o preparan una revisión de código a elegir qué archivo abrir primero, seguir sus dependencias y localizar cambios recientes.

## Guía del código

La lectura del repositorio pasa por [`src/github.js`](src/github.js), la distribución de edificios por [`src/layout.js`](src/layout.js) y el dibujo por [`src/city3d.js`](src/city3d.js). Si falta un archivo en la ciudad, comprueba primero si llegó en los datos.

### Comprobación práctica

Si una consulta a GitHub falla, abre primero el ejemplo incluido. Si la ciudad de ejemplo funciona, revisa la visibilidad del repositorio y el límite de solicitudes de GitHub. Si ambas vistas fallan, comprueba la disponibilidad de gráficos 3D en el navegador.

## Del punto de entrada al buscador de documentos

1. En **Ciudades listas**, elige `Andres-DLT/fundamenta-rag`. La instantánea incluida tiene 71 archivos, 44 puentes y 15 commits. Puedes explorarla sin cuenta ni token.
2. Selecciona **Color por → Dependencias**, activa **Puentes** y busca `app.py`. Haz clic en su edificio y revisa las importaciones en el inspector.
3. Busca `fundamenta/web.py`. Desde ahí se llega tanto a la recuperación de documentos como a la generación de respuestas. Usa **Abrir archivo en GitHub** para comprobar cómo se coordinan.
4. Borra el filtro, cambia a **Actividad (Churn)** y pulsa **Reproducir**. Compara los módulos que se iluminan con los que tenían más conexiones.

Este fragmento del [grafo incluido](data/showcase.json) muestra las importaciones que puedes seguir en la ciudad. Cada flecha va del archivo que importa al módulo que utiliza.

```mermaid
flowchart LR
    A["app.py"] --> W["fundamenta/web.py"]
    W --> L["loaders.py"]
    W --> C["chunking.py"]
    W --> R["retriever.py"]
    W --> G["generation.py"]
    W --> T["text.py"]
```

## Cómo leer el mapa

| Señal visual | Qué representa | Cómo interpretarla |
| --- | --- | --- |
| Distrito | Raíz o uno o dos niveles de carpetas | Ubica componentes sin desplegar todo el árbol. |
| Altura | Líneas de texto en escala logarítmica normalizada | Compara tamaños dentro de una misma ciudad. |
| Superficie | Combinación de tamaño y número de conexiones | Un archivo pequeño con muchas relaciones también gana espacio. |
| Color | Lenguaje, frecuencia de cambios observados o suma de conexiones entrantes y salientes | Cambia de criterio sin perder la posición del edificio. |
| Puente | Referencia interna detectada hacia otro archivo | Comprueba cada vínculo en el código antes de modificarlo. |

Usa la vista **Cenital** para comparar distritos, la **Isométrica** para distinguir alturas y **A ras de calle** para recorrer la ciudad. Hay temas de día y noche e interfaz en español e inglés.

## Arquitectura en el navegador

```mermaid
flowchart TD
    S["Tres instantáneas JSON"] --> M["Archivos, relaciones y commits"]
    G["GitHub REST y archivos de la rama predeterminada"] --> P["Filtrado y detección de imports"]
    P --> M
    M --> D["Treemap de distritos y parcelas"]
    D --> V["Escena Three.js y selección de edificios"]
    M --> H["Línea del tiempo"]
    H --> V
```

- [`src/github.js`](src/github.js) acepta `owner/repo` o la URL de un repositorio público. Reconoce rutas en JavaScript, TypeScript, Python y HTML. Para probar datos actuales, escribe `Andres-DLT/tinta` y pulsa **Construir ciudad**.
- [`src/layout.js`](src/layout.js) aplica *squarified treemap* dos veces para distribuir distritos y parcelas. El plano se reutiliza al reproducir los commits. Así resulta más fácil seguir un archivo a lo largo del tiempo.
- [`src/city3d.js`](src/city3d.js) dibuja la escena con [Three.js incluido en el repositorio](vendor/three.min.js). [`src/app.js`](src/app.js) conecta la cámara, la búsqueda, el inspector y la reproducción. Los ejemplos `micro-gpt-cristal`, `carreteras-neuronales` y `fundamenta-rag` se sirven localmente sin consultar la API.

### Qué queda fuera de la vista en vivo

Para reducir las solicitudes a GitHub, el cliente toma hasta **260 archivos** tras filtrar binarios, dependencias y archivos generados. Intenta leer el contenido de hasta **12 archivos de código** de menos de 120 000 bytes, o **28** con token opcional. En los demás estima las líneas a partir de los bytes. Las expresiones regulares pueden omitir alias, rutas calculadas u otras referencias.

La línea del tiempo combina el árbol actual con una muestra de hasta **24 commits recientes**. La primera aparición observada puede ser posterior a la creación del archivo. Si GitHub limita las solicitudes, usa las ciudades incluidas. La vista sirve para formular preguntas sobre el código y conviene contrastarlas con Git antes de tomar decisiones.

## Ejecutar y validar

Usa Node.js 22 y Python 3. El proyecto funciona sin instalar paquetes adicionales.

```bash
git clone https://github.com/Andres-DLT/repo-metropolis.git
cd repo-metropolis
npm test
npm run serve
```

Abre [localhost:8766](http://localhost:8766) en un navegador con WebGL. Si tu sistema usa `python` en lugar de `python3`, ejecuta `python -m http.server 8766` en lugar de `npm run serve`.

Las [pruebas de Node](test/metropolis.test.mjs) verifican el análisis de rutas e importaciones, la conservación del área sin solapamientos, la visibilidad por commit, los ejemplos y la coherencia de los controles y traducciones. El recorrido de arriba permite validar visualmente la cámara y los puentes.

Para actualizar los tres ejemplos, `npm run build-showcase` ejecuta [el generador](scripts/build_showcase.mjs) con GitHub CLI (`gh`) autenticado y reemplaza `data/showcase.json`. Los conteos del recorrido cambiarán al regenerar los datos.

## Licencia

[MIT](LICENSE) — © 2026 Andres De La Torre F.
