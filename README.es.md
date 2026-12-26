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
- **Alrededor del ranker (0.2.0):** tres piezas puras y opcionales, fuera de `paraTiRankingStages`:
  `oneContentOnceFilter` («un contenido, una vez»: de un original y sus copias, con `contentId` en cada copia, queda
  uno, con un orden total: de tu red > el original > el más reciente > el id mayor; «ya visto» y «No me interesa»
  cuentan por grupo; ponlo antes de los filtros del ranker), `seenBucketOf` y `countSeenBuckets` («ya visto» por
  franjas fijas en UTC, de un largo que divide 24 h; por defecto 6) y `tailReason` (un post de una segunda lista más
  antigua no se explica como `recent`, sino como `popular`).
- **Cómo lo usa Jobchain** (los números son su configuración actual; detalle en [README.md](README.md), «How Jobchain
  runs it»):
  - los posts **limitados por el análisis de riesgo** no se recomiendan (siguen en el perfil, en «Siguiendo» y al
    abrirlos);
  - **bloqueos en los dos sentidos**, también con el autor original de un repost, y la **cadena de copias comprobada**
    hasta el original (como mucho 5 saltos; si no se puede comprobar, los reposts se caen);
  - **un contenido, una vez** (`oneContentOnceFilter`);
  - **«ya visto» = franjas distintas de 6 h** (UTC): a la 3.ª franja en la que se te sirvió, deja de salir; con las
    señales encendidas y una app que manda impresiones, cuenta cada impresión real;
  - si tras los filtros quedan **menos de 100** candidatos en la ventana de 14 días, una **segunda lista** con los posts
    de antes de la ventana, hasta 60 días, va detrás, clasificada aparte y sin repetir nada de la primera
    (`tailReason`);
  - **Audios**: vida media de la frescura de **168 h** (36 h en lo demás);
  - **retención de señales**: tiempo visto y progreso 3 días, impresiones 63, «No me interesa» y «Ver menos» 90; el
    historial de posts servidos, 90 días, y se borra con el resto al dar de baja la cuenta;
  - **métricas solo con totales**: recuentos, tiempos y motivos agregados, nunca ids de personas, posts ni autores.
- **Nombres estables:** los nombres de etapa (`seen`, `not-interested`, `weighted-sum`, `author-diversity` y, desde
  0.2.0, `one-content-once`), los largos de franja admitidos (`SEEN_BUCKET_HOURS_ALLOWED`), el
  prefijo de etiqueta `section:` y los códigos de motivo forman parte del contrato (semver): cambiarlos rompe la
  compatibilidad. Los mensajes de error no: compara con `instanceof` o con `name`.
- **CommonJS:** el paquete es solo ESM, pero con Node.js 24 o posterior se carga también con `require()` (no tiene
  `await` de nivel superior; la CI lo comprueba).
- **Seguridad:** las vulnerabilidades se avisan en privado (ver [SECURITY.md](SECURITY.md)), nunca en una issue pública.
- **Licencia:** [Apache-2.0](LICENSE). Copyright 2026 Jobchain GmbH.
