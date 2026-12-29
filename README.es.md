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
  telemetría y no envía datos a ningún sitio. Lo que se le pasa sigue siendo **dato personal**, y el tiempo que alguien
  mira cada post dice mucho de esa persona: quien lo recoja necesita una base legal, informar con claridad, guardar lo
  mínimo y con un plazo, borrarlo con la cuenta, dejar apagarlo (basta con no pasar `looks`), no usarlo para otra cosa y no
  llevarlo a los logs. Con temas delicados (salud, religión, política, sexualidad) o menores, mejor no pasarlo. Esto no
  es asesoramiento legal.
- **Uso:** Node.js 24 o posterior (la CI prueba 24 y 26). `npm install github:jobchain/para-ti` (o desde una copia local); para desarrollar,
  `npm ci && npm test && npm run build`; ejemplo ejecutable con `npm run example`.
- **Modelo de interés (0.3.0):** otra forma de puntuar, `interestRankingStages`, que se elige en vez de la suma con
  pesos (que sigue igual). Mide la **tasa** (reacciones entre veces mostrado) y la compara con lo habitual en ti:
  gusto por el tema × autor × relación × calidad × frescura. La sección ya no tapa al tema, «No me interesa» puede
  enseñar algo, los gustos viejos pierden peso, ningún factor gana solo y no reaccionar no baja a un autor de pago.
  Desde 0.4.0 también aprende del **tiempo** que miras cada post (`looks`), si se lo pasas: menos que de un «me gusta»,
  comparado con lo habitual en ti, y solo sobre los temas. La nota del autor es la misma con tiempo que sin él (el
  ciberanzuelo vive de retener). Cada mirada cuenta una vez y pierde peso con su propia fecha.
  `npm run bench` compara las dos en una red simulada: la gente disfruta más lo que ve, a cambio de algo menos de
  variedad. Son personas inventadas: sirve para encontrar fallos, no para saber cuánto gustará a personas de verdad.
- **Alrededor del ranker (0.2.0):** tres piezas puras y opcionales, fuera de `paraTiRankingStages`:
  `oneContentOnceFilter` («un contenido, una vez»: de un original y sus copias, con `contentId` en cada copia, queda
  uno, con un orden total: de tu red (solo en una petición personalizada) > el original > el más reciente > el id
  mayor; «ya visto» (el máximo de cada id distinto: un post que traen dos fuentes no cuenta doble) y «No me interesa»
  cuentan por grupo, pero el que queda conserva su propio `seen`; un `contentId` vacío cuenta como ausente; ponlo
  antes de los filtros del ranker), `seenBucketOf` y `countSeenBuckets` («ya visto» por franjas fijas en UTC, de un
  largo que divide 24 h; el valor por defecto, hoy 6, es solo un punto de partida) y `tailReason` (un post de una segunda lista más
  antigua no se explica como `recent`, sino como `popular`).
- **Cómo lo usa Jobchain** (los números son su configuración por defecto; detalle en [README.md](README.md), «How Jobchain
  runs it»):
  - los posts se analizan por riesgo después de publicarse; uno marcado de **riesgo alto** no se recomienda en «Para
    ti» (personal ni anónimo), pero sigue en el perfil, en «Siguiendo» y al abrirlo;
  - **bloqueos en los dos sentidos**, también con el autor original de un repost, y la **cadena de copias comprobada**
    hasta el original (como mucho 5 saltos): si una cadena no pasa la comprobación, se cae ese repost; si no se pueden
    leer las cadenas, se caen todos los reposts y el resto del feed se sirve;
  - **un contenido, una vez**, con la misma regla que `oneContentOnceFilter` (hoy el servicio usa su propio código
    equivalente);
  - **«ya visto» = franjas distintas de 6 h** (UTC): a la 3.ª franja en la que se te sirvió, deja de salir; con las
    señales encendidas y una app que manda impresiones, cuenta cada impresión real;
  - si tras los filtros quedan **menos de 100** candidatos en la ventana de 14 días, una **segunda lista** con los posts
    de antes de la ventana, hasta 60 días, va detrás, clasificada aparte y sin repetir nada de la primera (si la
    ventana llegó a su tope de candidatos, sigue justo detrás de su último post); sus posts nunca salen como `recent`
    (la misma regla que `tailReason`);
  - **Audios**: vida media de la frescura de **168 h** (36 h en lo demás);
  - **retención de señales**: tiempo visto y progreso 3 días; las «vistas de verdad» que salen de ellos (que viste o
    leíste de verdad un post) 90 días; impresiones 63; «No me interesa» y «Ver menos» 90; el historial de posts servidos, 90
    días; todo se borra al dar de baja la cuenta;
  - **métricas solo con totales**: los logs y métricas del propio feed llevan recuentos, tiempos y motivos agregados,
    nunca ids de personas, posts ni autores.
- **Nombres estables:** los nombres de etapa (`seen`, `not-interested`, `weighted-sum`, `author-diversity` y, desde
  0.2.0, `one-content-once`, y desde la 0.3.0, `interest`), que se acepten al menos los largos de franja 1, 2, 3, 4, 6, 8, 12 y 24 h (el valor por
  defecto no forma parte del contrato), el
  prefijo de etiqueta `section:` y los códigos de motivo forman parte del contrato (semver): cambiarlos rompe la
  compatibilidad. Los mensajes de error no: compara con `instanceof` o con `name`.
- **CommonJS:** el paquete es solo ESM, pero con Node.js 24 o posterior se carga también con `require()` (no tiene
  `await` de nivel superior; la CI lo comprueba).
- **Seguridad:** las vulnerabilidades se avisan en privado (ver [SECURITY.md](SECURITY.md)), nunca en una issue pública.
- **Licencia:** [Apache-2.0](LICENSE). Copyright 2026 Jobchain GmbH.
