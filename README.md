# Repo Metropolis

Convierte cualquier repositorio público de GitHub en una **ciudad 3D explorable** en
Three.js: las carpetas forman distritos elevados con avenidas y rótulos, los archivos se
levantan como rascacielos según sus líneas de código, lenguaje y actividad (*churn*), los
`import` tienden puentes parabólicos entre edificios y una **línea del tiempo de commits**
permite ver crecer la ciudad paso a paso.

**▶ Explora en vivo: https://andres-dlt.github.io/repo-metropolis/**

## Características

- **Carga instantánea + GitHub API en vivo**: incluye 3 instantáneas reales preempaquetadas
  (`Andres-DLT/micro-gpt-cristal`, `Andres-DLT/carreteras-neuronales` y
  `Andres-DLT/fundamenta-rag`) más soporte para cualquier repositorio público (`owner/repo`
  o URL de GitHub, con campo opcional de token personal en memoria para 5 000 req/h).
- **Planificador urbano Squarified Treemap** ([`src/layout.js`](src/layout.js)): coloca
  distritos y parcelas sin solapamiento optimizando la relación de aspecto.
- **Puentes de dependencias reales** ([`src/github.js`](src/github.js)): analiza `import`
  ES, `require`, `from ... import` de Python y enlaces HTML para trazar arcos 3D.
- **Tres mapas de color**: Lenguaje, Actividad (*Churn* en commits) y Centralidad de
  dependencias, más iluminación Día / Noche y conmutación **ES / EN**.
- **Línea del tiempo de commits**: reproduce el historial observando nacer los edificios y
  destellar los módulos modificados en cada commit.
- **Sin dependencias de CDN ni bundler**: `three.min.js` viene empaquetado localmente en
  `vendor/` para carga rápida y funcionamiento sin conexión.

## Uso local y pruebas

```bash
npm test      # pruebas de treemap sin solapamiento, parser de imports, showcase y DOM
npm run serve # abre http://localhost:8766
```

## Licencia

[MIT](LICENSE) — © 2026 Andres De La Torre F.
