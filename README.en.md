# Repo Metropolis

[Open the live site](https://andres-dlt.github.io/repo-metropolis/?view=guided&lang=en) · [Documentación en español](README.md) · [Portfolio](https://andres-dlt.github.io/?lang=en)

Find a useful starting point in a public codebase by exploring a city of files and imports.

## Try it

Start with the bundled example. Pick a building with several bridges and follow one to its destination. Open both files and check which import explains that connection.

## How it works

Building size represents lines of code and bridges represent detected dependencies. The sample keeps the first visit independent of GitHub API limits. Dynamic imports and runtime relationships may be missing, so use the map to choose which files to inspect.

## Verify locally

Run `npm test` with Node 22. Trace the bundled snapshot through the layout and rendering modules. Compare the same snapshot between changes to avoid attributing upstream edits to the layout.

## Read the source

- [`data/showcase.json`](data/showcase.json)
- [`src/github.js`](src/github.js)
- [`src/layout.js`](src/layout.js)
- [`src/city3d.js`](src/city3d.js)
- [`test/metropolis.test.mjs`](test/metropolis.test.mjs)
