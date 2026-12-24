# para-ti (resumen en español)

Ordenador del feed **«Para ti»** en TypeScript puro y sin dependencias en tiempo de ejecución. La documentación
completa está en inglés en [README.md](README.md).

- **Qué es:** un pipeline de recomendación por etapas (hidratar la petición → fuentes → hidratar candidatos → filtros →
  puntuadores → selector → efectos) y, encima, el ranker «Para ti»: suma ponderada de afinidad con el autor, calidad de
  interacción, frescura y tema; diversidad de autores; y el motivo de cada post («¿Por qué veo esto?»).
- **Inspiración:** el diseño del algoritmo abierto de X ([xai-org/x-algorithm](https://github.com/xai-org/x-algorithm),
  Apache-2.0). Es una implementación independiente: no se ha copiado código (ver [NOTICE](NOTICE)).
- **Qué no incluye:** almacenamiento, recogida de eventos ni bloqueos o silenciados (los autores bloqueados se
  excluyen en tus fuentes o con un `Filter` propio).
- **Privacidad:** los eventos se quedan en los servidores de quien lo usa; la librería no tiene código de red ni
  telemetría y no envía datos a ningún sitio.
- **Uso:** Node.js 24 o posterior (la CI prueba 24 y 26). `npm install github:jobchain/para-ti` (o desde una copia local); para desarrollar,
  `npm ci && npm test && npm run build`; ejemplo ejecutable con `npm run example`.
- **Nombres estables:** los nombres de etapa (`seen`, `not-interested`, `weighted-sum`, `author-diversity`), el
  prefijo de etiqueta `section:` y los códigos de motivo forman parte del contrato (semver): cambiarlos rompe la
  compatibilidad. Los mensajes de error no: compara con `instanceof` o con `name`.
- **CommonJS:** el paquete es solo ESM, pero con Node.js 24 o posterior se carga también con `require()` (no tiene
  `await` de nivel superior; la CI lo comprueba).
- **Seguridad:** las vulnerabilidades se avisan en privado (ver [SECURITY.md](SECURITY.md)), nunca en una issue pública.
- **Licencia:** [Apache-2.0](LICENSE). Copyright 2026 Jobchain GmbH.
