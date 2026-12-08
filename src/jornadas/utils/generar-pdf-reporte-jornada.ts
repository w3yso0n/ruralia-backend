import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';

/**
 * PDF "Reporte de jornada", diseño A + C (docs/Reporte de jornada - diseno
 * A+C.md): encabezado institucional, tabla de control, respuestas en grid
 * compacto con "Sin registro", observaciones, evidencia fotográfica y firmas.
 *
 * Nada depende de preguntas concretas: todo se arma por el tipo de respuesta.
 * Las medidas del documento de diseño están en px; aquí van en pt (x 0.75).
 */

// ---------------------------------------------------------------------------
// Datos de entrada (los arma JornadasService a partir de la jornada)
// ---------------------------------------------------------------------------

export type TipoCampoReporte =
  | 'CAMPO'
  | 'TEXTO_LARGO'
  | 'FOTO'
  | 'FIRMA'
  | 'TABLA';

export interface CampoReporte {
  etiqueta: string;
  tipo: TipoCampoReporte;
  /** Texto ya formateado. null o vacío = sin dato. */
  valor: string | null;
  /** FOTO / FIRMA: imagen lista para PDFKit (JPEG o PNG). */
  imagen?: Buffer | null;
  /** Fecha de la foto, si se conoce (dd/mm/aaaa). */
  fechaImagen?: string | null;
  /** FIRMA: nombre y documento, solo si se pueden asociar con certeza. */
  firmante?: string | null;
  /** Sección del formulario, si la plantilla la define. */
  seccion?: string | null;
  tabla?: {
    columnas: Array<{ clave: string; etiqueta: string }>;
    filas: Array<Record<string, string | null>>;
  };
}

export interface EnvioReporte {
  /** Solo si la jornada tiene varios envíos (p. ej. nombre de la persona). */
  titulo?: string | null;
  campos: CampoReporte[];
}

export interface DatosReporteJornada {
  titulo: string;
  subtitulo: string;
  proyecto: string;
  actividad?: string | null;
  subactividadMeta?: string | null;
  codigo: string;
  fechaJornada: string;
  agente?: string | null;
  fechaVisita?: string | null;
  beneficiario?: string | null;
  veredaUnidades?: string | null;
  observacionesJornada?: string | null;
  envios: EnvioReporte[];
  logoCliente?: Buffer | null;
  logoConvenio?: Buffer | null;
  /** Color institucional; por defecto el acento del diseño. */
  acento?: string;
  generadoEn: Date;
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

const px = (v: number) => v * 0.75;

const PAGINA_ANCHO = 612;
const PAGINA_ALTO = 792;
const MARGEN_X = px(72); // 54 pt
const MARGEN_ARRIBA = px(56); // 42 pt
const MARGEN_ABAJO = px(72); // 54 pt
const ANCHO = PAGINA_ANCHO - MARGEN_X * 2; // 504 pt
const LIMITE_Y = PAGINA_ALTO - MARGEN_ABAJO;

const ACENTO_POR_DEFECTO = '#2d5a52';
const C = {
  texto: '#141716',
  secundario: '#3a4442',
  etiqueta: '#5a6462',
  vacio: '#767676',
  bordeFuerte: '#8c9794',
  borde: '#b9c2bf',
  bordeCampo: '#d5dedb',
  fondoEtiqueta: '#f3f5f4',
  lineaPie: '#c7d0cd',
};

const T = {
  h1: px(17),
  subtitulo: px(12.5),
  barra: px(13),
  tituloSeccion: px(14),
  etiqueta: px(12),
  valor: px(13.5),
  pequeno: px(12),
};

const F = { reg: 'Reg', semi: 'Semi', bold: 'Bold', mono: 'Mono' };

function rutaAsset(...partes: string[]): string | null {
  const bases = [
    join(process.cwd(), 'assets'),
    join(__dirname, '..', '..', '..', 'assets'),
    join(__dirname, '..', '..', '..', '..', 'assets'),
  ];
  for (const base of bases) {
    const ruta = join(base, ...partes);
    if (existsSync(ruta)) return ruta;
  }
  return null;
}

function registrarFuentes(doc: PDFKit.PDFDocument) {
  const fuentes: Array<[string, string, string]> = [
    [F.reg, 'IBMPlexSans-Regular.ttf', 'Helvetica'],
    [F.semi, 'IBMPlexSans-SemiBold.ttf', 'Helvetica-Bold'],
    [F.bold, 'IBMPlexSans-Bold.ttf', 'Helvetica-Bold'],
    [F.mono, 'IBMPlexMono-Regular.ttf', 'Courier'],
  ];
  for (const [nombre, archivo, respaldo] of fuentes) {
    const ruta = rutaAsset('fuentes', archivo);
    doc.registerFont(nombre, ruta ?? respaldo);
  }
}

function cargarLogoRuralia(): Buffer | null {
  const ruta = rutaAsset('logo-ruralia.png');
  if (!ruta) return null;
  try {
    return readFileSync(ruta);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Generador
// ---------------------------------------------------------------------------

export function generarPdfReporteJornada(
  datos: DatosReporteJornada,
): Promise<Buffer> {
  const acento = datos.acento || ACENTO_POR_DEFECTO;
  const doc = new PDFDocument({
    size: 'LETTER',
    // Margen inferior 0: los saltos de página los decide el generador, para
    // no partir campos, fotos ni firmas.
    margins: { top: MARGEN_ARRIBA, bottom: 0, left: MARGEN_X, right: MARGEN_X },
    bufferPages: true,
    info: { Title: `${datos.titulo} · ${datos.codigo}`, Author: 'Ruralia' },
  });
  registrarFuentes(doc);

  const trozos: Buffer[] = [];
  doc.on('data', (t: Buffer) => trozos.push(t));
  const terminado = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(trozos)));
    doc.on('error', reject);
  });

  let y = MARGEN_ARRIBA;
  let numeroSeccion = 0;

  const nuevaPagina = () => {
    doc.addPage();
    y = MARGEN_ARRIBA;
  };
  const cabe = (alto: number) => y + alto <= LIMITE_Y;
  const asegurar = (alto: number) => {
    if (!cabe(alto) && y > MARGEN_ARRIBA) nuevaPagina();
  };

  const altoTexto = (
    texto: string,
    fuente: string,
    tamano: number,
    ancho: number,
    lineGap = 0,
  ) =>
    doc
      .font(fuente)
      .fontSize(tamano)
      .heightOfString(texto, { width: ancho, lineGap });

  const escribir = (
    texto: string,
    x: number,
    yy: number,
    fuente: string,
    tamano: number,
    color: string,
    opciones: PDFKit.Mixins.TextOptions = {},
  ) => {
    doc
      .font(fuente)
      .fontSize(tamano)
      .fillColor(color)
      .text(texto, x, yy, { lineBreak: true, ...opciones });
  };

  /** Divide un texto en líneas que caben en `ancho` (para partir entre páginas). */
  const envolver = (
    texto: string,
    fuente: string,
    tamano: number,
    ancho: number,
  ) => {
    doc.font(fuente).fontSize(tamano);
    const lineas: string[] = [];
    for (const parrafo of texto.split(/\r?\n/)) {
      if (!parrafo.trim()) {
        lineas.push('');
        continue;
      }
      let actual = '';
      for (const palabra of parrafo.split(/\s+/)) {
        const prueba = actual ? `${actual} ${palabra}` : palabra;
        if (doc.widthOfString(prueba) <= ancho || !actual) {
          actual = prueba;
        } else {
          lineas.push(actual);
          actual = palabra;
        }
      }
      if (actual) lineas.push(actual);
    }
    return lineas;
  };

  // --- 4. Encabezado --------------------------------------------------------
  const dibujarEncabezado = () => {
    const logos = [datos.logoCliente, datos.logoConvenio].filter(
      (l): l is Buffer => Boolean(l),
    );
    const anchoIzq = px(150);
    const anchoDer = logos.length ? px(150) : 0;
    const anchoCentro = ANCHO - anchoIzq - anchoDer;
    const pad = px(12);

    const hTitulo = altoTexto(
      datos.titulo,
      F.bold,
      T.h1,
      anchoCentro - pad * 2,
    );
    const hSub = altoTexto(
      datos.subtitulo,
      F.reg,
      T.subtitulo,
      anchoCentro - pad * 2,
    );
    const alto = Math.max(px(72), hTitulo + px(4) + hSub + pad * 2);
    const x0 = MARGEN_X;

    doc.save();
    doc.lineWidth(0.75).strokeColor(C.bordeFuerte);
    doc.rect(x0, y, ANCHO, alto).stroke();
    doc
      .moveTo(x0 + anchoIzq, y)
      .lineTo(x0 + anchoIzq, y + alto)
      .stroke();
    if (anchoDer) {
      doc
        .moveTo(x0 + anchoIzq + anchoCentro, y)
        .lineTo(x0 + anchoIzq + anchoCentro, y + alto)
        .stroke();
    }
    doc.restore();

    // Izquierda: logo + RURALIA
    const logo = cargarLogoRuralia();
    const lado = px(40);
    const yLogo = y + (alto - lado) / 2;
    if (logo) {
      try {
        doc.image(logo, x0 + pad, yLogo, { fit: [lado, lado] });
      } catch {
        // logo ilegible: solo el texto
      }
    }
    escribir(
      'RURALIA',
      x0 + pad + (logo ? lado + px(6) : 0),
      y + alto / 2 - px(15) * 0.6,
      F.bold,
      px(15),
      acento,
      { lineBreak: false },
    );

    // Centro: título y subtítulo
    const yTexto = y + (alto - (hTitulo + px(4) + hSub)) / 2;
    escribir(datos.titulo, x0 + anchoIzq + pad, yTexto, F.bold, T.h1, C.texto, {
      width: anchoCentro - pad * 2,
      align: 'center',
    });
    escribir(
      datos.subtitulo,
      x0 + anchoIzq + pad,
      yTexto + hTitulo + px(4),
      F.reg,
      T.subtitulo,
      C.secundario,
      { width: anchoCentro - pad * 2, align: 'center' },
    );

    // Derecha: logos del cliente y del convenio, solo los que existen
    if (logos.length) {
      const xDer = x0 + anchoIzq + anchoCentro;
      const altoCasilla = alto / logos.length;
      logos.forEach((img, i) => {
        const yc = y + altoCasilla * i;
        if (i > 0) {
          doc
            .save()
            .lineWidth(0.75)
            .strokeColor(C.bordeFuerte)
            .moveTo(xDer, yc)
            .lineTo(xDer + anchoDer, yc)
            .stroke()
            .restore();
        }
        try {
          doc.image(img, xDer + px(8), yc + px(8), {
            fit: [anchoDer - px(16), altoCasilla - px(16)],
            align: 'center',
            valign: 'center',
          });
        } catch {
          // logo ilegible: casilla vacía
        }
      });
    }
    y += alto;
  };

  // --- 5. Tabla de control ---------------------------------------------------
  const dibujarTablaControl = () => {
    const anchoEtq = px(118);
    const anchoVal = ANCHO / 2 - anchoEtq;
    const pad = px(6);

    type Celda = { etiqueta: string; valor: string; fuente?: string };
    const celdas: Celda[] = [];
    const agregar = (
      etiqueta: string,
      valor?: string | null,
      fuente?: string,
    ) => {
      if (valor) celdas.push({ etiqueta, valor, fuente });
    };
    agregar('Actividad', datos.actividad);
    agregar('Subactividad / meta', datos.subactividadMeta);
    agregar('Código jornada', datos.codigo, F.mono);
    agregar('Fecha jornada', datos.fechaJornada);
    agregar('Agente', datos.agente);
    agregar('Fecha visita', datos.fechaVisita);
    agregar('Beneficiario', datos.beneficiario, F.semi);
    agregar('Vereda / unidades', datos.veredaUnidades);

    const filas: Celda[][] = [
      [{ etiqueta: 'Proyecto', valor: datos.proyecto }],
    ];
    for (let i = 0; i < celdas.length; i += 2)
      filas.push(celdas.slice(i, i + 2));

    doc.save().lineWidth(0.75).strokeColor(C.borde);
    for (const fila of filas) {
      const completa = fila.length === 1;
      const anchoValor = completa ? ANCHO - anchoEtq : anchoVal;
      const altoFila =
        Math.max(
          ...fila.map((c) =>
            Math.max(
              altoTexto(c.etiqueta, F.semi, T.etiqueta, anchoEtq - pad * 2),
              altoTexto(
                c.valor,
                c.fuente ?? F.reg,
                T.valor,
                anchoValor - pad * 2,
              ),
            ),
          ),
        ) +
        pad * 2;
      fila.forEach((celda, i) => {
        const x = MARGEN_X + i * (ANCHO / 2);
        doc
          .rect(x, y, anchoEtq, altoFila)
          .fillAndStroke(C.fondoEtiqueta, C.borde);
        doc.rect(x + anchoEtq, y, anchoValor, altoFila).stroke();
        escribir(
          celda.etiqueta,
          x + pad,
          y + pad,
          F.semi,
          T.etiqueta,
          C.secundario,
          {
            width: anchoEtq - pad * 2,
          },
        );
        escribir(
          celda.valor,
          x + anchoEtq + pad,
          y + pad,
          celda.fuente ?? F.reg,
          T.valor,
          C.texto,
          {
            width: anchoValor - pad * 2,
          },
        );
      });
      // Fila impar: la celda derecha queda vacía pero con borde.
      if (!completa && fila.length === 1) {
        doc.rect(MARGEN_X + ANCHO / 2, y, ANCHO / 2, altoFila).stroke();
      }
      y += altoFila;
    }
    doc.restore();
  };

  // --- 6. Resumen de diligenciamiento ---------------------------------------
  const todos = datos.envios.flatMap((e) =>
    e.campos.filter((c) => c.tipo !== 'FOTO' && c.tipo !== 'FIRMA'),
  );
  const conDato = (c: CampoReporte) =>
    c.tipo === 'TABLA'
      ? Boolean(c.tabla?.filas.length)
      : Boolean(c.valor?.trim());
  const totalConDato = todos.filter(conDato).length;

  const dibujarResumen = () => {
    if (!todos.length) return;
    y += px(10);
    const completo = totalConDato === todos.length;
    doc
      .font(F.reg)
      .fontSize(T.pequeno)
      .fillColor(C.secundario)
      .text(
        completo ? 'Formulario completo: ' : 'Formulario diligenciado: ',
        MARGEN_X,
        y,
        {
          continued: true,
          width: ANCHO,
        },
      )
      .font(F.semi)
      .fillColor(C.texto)
      .text(`${totalConDato} de ${todos.length}`, { continued: true })
      .font(F.reg)
      .fillColor(C.secundario)
      .text(
        completo
          ? ' campos diligenciados.'
          : ' campos diligenciados. Los campos sin dato se listan al pie de cada sección.',
      );
    y = doc.y + px(6);
  };

  // --- 7. Respuestas: títulos, grid, tablas y "Sin registro" ---------------
  const altoTituloSeccion = () =>
    altoTexto('X', F.bold, T.tituloSeccion, ANCHO) + px(10);

  const dibujarTituloSeccion = (titulo: string, derecha?: string) => {
    numeroSeccion += 1;
    const texto = `${numeroSeccion}. ${titulo}`;
    escribir(texto, MARGEN_X, y, F.bold, T.tituloSeccion, C.texto, {
      width: ANCHO - (derecha ? px(160) : 0),
    });
    const hTitulo = doc.y - y;
    if (derecha) {
      escribir(
        derecha,
        MARGEN_X + ANCHO - px(160),
        y + px(2),
        F.reg,
        T.pequeno,
        C.etiqueta,
        {
          width: px(160),
          align: 'right',
        },
      );
    }
    y += hTitulo + px(3);
    doc
      .save()
      .lineWidth(0.75)
      .strokeColor(C.borde)
      .moveTo(MARGEN_X, y)
      .lineTo(MARGEN_X + ANCHO, y)
      .stroke()
      .restore();
    y += px(8);
  };

  const COLUMNAS = 3;
  const GAP_X = px(12);
  const GAP_Y = px(8);
  const ANCHO_CAMPO = (ANCHO - GAP_X * (COLUMNAS - 1)) / COLUMNAS;
  const PAD_CAMPO_X = px(8);
  const PAD_CAMPO_Y = px(6);

  const altoCampo = (c: CampoReporte) =>
    PAD_CAMPO_Y * 2 +
    altoTexto(c.etiqueta, F.reg, T.etiqueta, ANCHO_CAMPO - PAD_CAMPO_X * 2) +
    px(2) +
    altoTexto(c.valor ?? '', F.semi, T.valor, ANCHO_CAMPO - PAD_CAMPO_X * 2);

  const filasGrid = (campos: CampoReporte[]) => {
    const filas: CampoReporte[][] = [];
    for (let i = 0; i < campos.length; i += COLUMNAS)
      filas.push(campos.slice(i, i + COLUMNAS));
    return filas;
  };

  const dibujarFilaGrid = (fila: CampoReporte[]) => {
    const alto = Math.max(...fila.map(altoCampo));
    asegurar(alto);
    fila.forEach((c, i) => {
      const x = MARGEN_X + i * (ANCHO_CAMPO + GAP_X);
      doc.save().rect(x, y, px(2), alto).fill(C.bordeCampo).restore();
      escribir(
        c.etiqueta,
        x + PAD_CAMPO_X,
        y + PAD_CAMPO_Y,
        F.reg,
        T.etiqueta,
        C.etiqueta,
        {
          width: ANCHO_CAMPO - PAD_CAMPO_X * 2,
        },
      );
      escribir(
        c.valor ?? '',
        x + PAD_CAMPO_X,
        doc.y + px(2),
        F.semi,
        T.valor,
        C.texto,
        {
          width: ANCHO_CAMPO - PAD_CAMPO_X * 2,
        },
      );
    });
    y += alto + GAP_Y;
  };

  const dibujarTabla = (c: CampoReporte) => {
    const tabla = c.tabla!;
    const pad = px(5);
    const n = Math.max(1, tabla.columnas.length);
    const anchoCol = ANCHO / n;
    const altoFila = (textos: string[], fuente: string) =>
      Math.max(
        ...textos.map((t) =>
          altoTexto(t || '—', fuente, T.etiqueta, anchoCol - pad * 2),
        ),
      ) +
      pad * 2;

    const encabezado = tabla.columnas.map((col) => col.etiqueta);
    const hEnc = altoFila(encabezado, F.semi);
    const hEtiqueta = altoTexto(c.etiqueta, F.semi, T.etiqueta, ANCHO) + px(4);
    const primera = tabla.filas[0];
    asegurar(
      hEtiqueta +
        hEnc +
        (primera
          ? altoFila(
              tabla.columnas.map((col) => primera[col.clave] ?? ''),
              F.reg,
            )
          : 0),
    );
    escribir(c.etiqueta, MARGEN_X, y, F.semi, T.etiqueta, C.secundario, {
      width: ANCHO,
    });
    y += hEtiqueta;

    const dibujarEncabezadoTabla = () => {
      doc.save().lineWidth(0.75).strokeColor(C.borde);
      encabezado.forEach((t, i) => {
        const x = MARGEN_X + i * anchoCol;
        doc.rect(x, y, anchoCol, hEnc).fillAndStroke(C.fondoEtiqueta, C.borde);
        escribir(t, x + pad, y + pad, F.semi, T.etiqueta, C.secundario, {
          width: anchoCol - pad * 2,
        });
      });
      doc.restore();
      y += hEnc;
    };
    dibujarEncabezadoTabla();

    for (const fila of tabla.filas) {
      const textos = tabla.columnas.map((col) => fila[col.clave] ?? '');
      const h = altoFila(textos, F.reg);
      if (!cabe(h)) {
        nuevaPagina();
        dibujarEncabezadoTabla();
      }
      doc.save().lineWidth(0.75).strokeColor(C.borde);
      textos.forEach((t, i) => {
        const x = MARGEN_X + i * anchoCol;
        doc.rect(x, y, anchoCol, h).stroke();
        escribir(
          t || '—',
          x + pad,
          y + pad,
          F.reg,
          T.etiqueta,
          t ? C.texto : C.vacio,
          {
            width: anchoCol - pad * 2,
          },
        );
      });
      doc.restore();
      y += h;
    }
    if (!tabla.filas.length) {
      escribir(
        'Sin filas registradas',
        MARGEN_X,
        y + px(4),
        F.reg,
        T.pequeno,
        C.vacio,
      );
      y = doc.y;
    }
    y += GAP_Y + px(4);
  };

  const dibujarSinRegistro = (vacios: CampoReporte[]) => {
    if (!vacios.length) return;
    const texto = vacios.map((c) => c.etiqueta).join(' · ');
    const h = altoTexto(`Sin registro: ${texto}`, F.reg, T.pequeno, ANCHO);
    asegurar(Math.min(h, px(40)));
    doc
      .font(F.semi)
      .fontSize(T.pequeno)
      .fillColor(C.secundario)
      .text('Sin registro: ', MARGEN_X, y, { continued: true, width: ANCHO })
      .font(F.reg)
      .fillColor(C.vacio)
      .text(texto);
    y = doc.y + px(10);
  };

  /** Una sección de respuestas: grid, tablas y la línea "Sin registro". */
  const dibujarSeccionRespuestas = (titulo: string, campos: CampoReporte[]) => {
    const grid = campos.filter((c) => c.tipo === 'CAMPO' && conDato(c));
    const tablas = campos.filter((c) => c.tipo === 'TABLA' && conDato(c));
    const vacios = campos.filter(
      (c) =>
        (c.tipo === 'CAMPO' ||
          c.tipo === 'TABLA' ||
          c.tipo === 'TEXTO_LARGO') &&
        !conDato(c),
    );
    const contables = campos.filter(
      (c) => c.tipo !== 'FOTO' && c.tipo !== 'FIRMA',
    );
    const llenos = contables.filter(conDato).length;
    const filas = filasGrid(grid);

    // Sin título huérfano: título + primera fila juntos.
    const primerAlto = filas[0] ? Math.max(...filas[0].map(altoCampo)) : px(16);
    asegurar(altoTituloSeccion() + primerAlto + px(8));
    dibujarTituloSeccion(
      titulo,
      `${llenos} de ${contables.length} campos con dato`,
    );

    for (const fila of filas) dibujarFilaGrid(fila);
    for (const tabla of tablas) dibujarTabla(tabla);
    dibujarSinRegistro(vacios);
  };

  // --- 8. Observaciones / texto largo ---------------------------------------
  const dibujarObservaciones = (
    bloques: Array<{ etiqueta: string; texto: string }>,
  ) => {
    if (!bloques.length) return;
    const lineGap = T.valor * 0.55;
    const altoLinea =
      doc.font(F.reg).fontSize(T.valor).currentLineHeight() + lineGap;
    asegurar(altoTituloSeccion() + px(18) + altoLinea * 2);
    dibujarTituloSeccion('Observaciones');
    for (const bloque of bloques) {
      const hEtq =
        altoTexto(bloque.etiqueta, F.semi, T.etiqueta, ANCHO) + px(3);
      asegurar(hEtq + altoLinea * 2);
      escribir(bloque.etiqueta, MARGEN_X, y, F.semi, T.etiqueta, C.secundario, {
        width: ANCHO,
      });
      y += hEtq;
      // Se parte entre páginas solo entre líneas.
      for (const linea of envolver(bloque.texto, F.reg, T.valor, ANCHO)) {
        if (!cabe(altoLinea)) nuevaPagina();
        escribir(linea, MARGEN_X, y, F.reg, T.valor, C.texto, {
          width: ANCHO,
          lineBreak: false,
        });
        y += altoLinea;
      }
      y += px(8);
    }
  };

  // --- Barra de sección (estilo A) y recuadro que puede cruzar páginas -------
  const ALTO_BARRA = T.barra + px(12);
  const dibujarBarra = (titulo: string) => {
    numeroSeccion += 1;
    doc.save().rect(MARGEN_X, y, ANCHO, ALTO_BARRA).fill(acento).restore();
    escribir(
      `${numeroSeccion}. ${titulo}`.toUpperCase(),
      MARGEN_X + px(10),
      y + (ALTO_BARRA - T.barra) / 2 - 1,
      F.semi,
      T.barra,
      '#ffffff',
      { characterSpacing: T.barra * 0.06, lineBreak: false },
    );
    y += ALTO_BARRA;
  };

  const PAD_CAJA = px(12);
  const INTERIOR = ANCHO - PAD_CAJA * 2;
  /** Recuadro por tramo de página: se cierra al saltar y se reabre en la siguiente. */
  const recuadro = () => {
    let inicio = y;
    return {
      saltar: () => {
        cerrarTramo(inicio, y + PAD_CAJA);
        nuevaPagina();
        inicio = y;
        y += PAD_CAJA;
      },
      cerrar: () => {
        cerrarTramo(inicio, y + PAD_CAJA);
        y += PAD_CAJA + px(16);
      },
    };
  };
  const cerrarTramo = (desde: number, hasta: number) => {
    doc
      .save()
      .lineWidth(0.75)
      .strokeColor(C.borde)
      .rect(MARGEN_X, desde, ANCHO, hasta - desde)
      .stroke()
      .restore();
  };

  // --- 9. Evidencia fotográfica ---------------------------------------------
  const dibujarEvidencia = (fotos: CampoReporte[]) => {
    if (!fotos.length) return;
    const n = fotos.length;
    const GAP = px(12);
    const ALTO_PIE = altoTexto('X', F.reg, T.pequeno, INTERIOR) + px(4);

    // Filas según la cantidad (sección 9 del diseño).
    type FilaFotos = { fotos: CampoReporte[]; columnas: number; alto: number };
    const filas: FilaFotos[] = [];
    if (n === 1) filas.push({ fotos, columnas: 1, alto: px(300) });
    else if (n === 2) filas.push({ fotos, columnas: 2, alto: px(182) });
    else if (n === 3) filas.push({ fotos, columnas: 3, alto: px(140) });
    else
      for (let i = 0; i < n; i += 2)
        filas.push({
          fotos: fotos.slice(i, i + 2),
          columnas: 2,
          alto: px(182),
        });

    const altoFila = (f: FilaFotos) => {
      const ancho = (INTERIOR - GAP * (f.columnas - 1)) / f.columnas;
      const pies = f.fotos.map((foto) =>
        altoTexto(
          pieFoto(foto, fotos.indexOf(foto) + 1, n),
          F.reg,
          T.pequeno,
          ancho,
        ),
      );
      return Math.max(ALTO_PIE, ...pies) + px(4) + f.alto;
    };
    const pieFoto = (foto: CampoReporte, i: number, total: number) =>
      `Foto ${i} de ${total} · ${foto.etiqueta}${foto.fechaImagen ? ` · ${foto.fechaImagen}` : ''}`;

    asegurar(ALTO_BARRA + PAD_CAJA * 2 + altoFila(filas[0]));
    dibujarBarra('Evidencia fotográfica');
    const caja = recuadro();
    y += PAD_CAJA;

    filas.forEach((fila, indiceFila) => {
      const alto = altoFila(fila);
      if (!cabe(alto + PAD_CAJA)) caja.saltar();
      const ancho = (INTERIOR - GAP * (fila.columnas - 1)) / fila.columnas;
      const altoPies = alto - fila.alto - px(4);
      fila.fotos.forEach((foto, i) => {
        const x = MARGEN_X + PAD_CAJA + i * (ancho + GAP);
        escribir(
          pieFoto(foto, fotos.indexOf(foto) + 1, n),
          x,
          y,
          F.reg,
          T.pequeno,
          C.secundario,
          {
            width: ancho,
          },
        );
        const yImg = y + altoPies + px(4);
        dibujarImagenCover(foto.imagen, x, yImg, ancho, fila.alto);
      });
      y += alto + (indiceFila < filas.length - 1 ? GAP : 0);
    });
    caja.cerrar();
  };

  const dibujarImagenCover = (
    img: Buffer | null | undefined,
    x: number,
    yy: number,
    w: number,
    h: number,
  ) => {
    doc.save().rect(x, yy, w, h).fill(C.fondoEtiqueta).restore();
    if (!img) {
      escribir(
        'Imagen no disponible',
        x,
        yy + h / 2 - T.pequeno / 2,
        F.reg,
        T.pequeno,
        C.vacio,
        {
          width: w,
          align: 'center',
        },
      );
      return;
    }
    try {
      doc.save().rect(x, yy, w, h).clip();
      doc.image(img, x, yy, {
        cover: [w, h],
        align: 'center',
        valign: 'center',
      });
      doc.restore();
    } catch {
      doc.restore();
      escribir(
        'Imagen no disponible',
        x,
        yy + h / 2 - T.pequeno / 2,
        F.reg,
        T.pequeno,
        C.vacio,
        {
          width: w,
          align: 'center',
        },
      );
    }
  };

  // --- 10. Firmas -----------------------------------------------------------
  const dibujarFirmas = (firmas: CampoReporte[]) => {
    if (!firmas.length) return;
    const GAP = px(12);
    const anchoCasilla = (INTERIOR - GAP) / 2;
    const ALTO_IMG = px(64);
    const ANCHO_IMG = px(180);

    const altoCasilla = (f: CampoReporte) =>
      ALTO_IMG +
      px(8) +
      altoTexto(rolFirma(f.etiqueta), F.semi, T.pequeno, anchoCasilla) +
      (f.firmante
        ? altoTexto(f.firmante, F.reg, T.pequeno, anchoCasilla) + px(2)
        : 0);

    const filas: CampoReporte[][] = [];
    for (let i = 0; i < firmas.length; i += 2)
      filas.push(firmas.slice(i, i + 2));
    const altos = filas.map((f) => Math.max(...f.map(altoCasilla)));
    const total =
      ALTO_BARRA + PAD_CAJA * 2 + altos.reduce((a, b) => a + b + GAP, -GAP);

    // Ideal: todas las firmas juntas. Si no caben aquí pero sí en una página, saltar.
    if (!cabe(total) && total <= LIMITE_Y - MARGEN_ARRIBA) nuevaPagina();
    else asegurar(ALTO_BARRA + PAD_CAJA * 2 + altos[0]);

    dibujarBarra('Firmas');
    const caja = recuadro();
    y += PAD_CAJA;
    filas.forEach((fila, i) => {
      if (!cabe(altos[i] + PAD_CAJA)) caja.saltar();
      fila.forEach((firma, j) => {
        const x = MARGEN_X + PAD_CAJA + j * (anchoCasilla + GAP);
        const xImg = x + (anchoCasilla - ANCHO_IMG) / 2;
        if (firma.imagen) {
          try {
            doc.image(firma.imagen, xImg, y, {
              fit: [ANCHO_IMG, ALTO_IMG],
              align: 'center',
              valign: 'bottom',
            });
          } catch {
            escribir(
              'Firma no legible',
              x,
              y + ALTO_IMG / 2,
              F.reg,
              T.pequeno,
              C.vacio,
              {
                width: anchoCasilla,
                align: 'center',
              },
            );
          }
        } else {
          escribir(
            'Sin firma registrada',
            x,
            y + ALTO_IMG / 2,
            F.reg,
            T.pequeno,
            C.vacio,
            {
              width: anchoCasilla,
              align: 'center',
            },
          );
        }
        const yLinea = y + ALTO_IMG + px(4);
        doc
          .save()
          .lineWidth(0.75)
          .strokeColor(C.texto)
          .moveTo(x + px(12), yLinea)
          .lineTo(x + anchoCasilla - px(12), yLinea)
          .stroke()
          .restore();
        escribir(
          rolFirma(firma.etiqueta),
          x,
          yLinea + px(4),
          F.semi,
          T.pequeno,
          C.texto,
          {
            width: anchoCasilla,
            align: 'center',
          },
        );
        if (firma.firmante) {
          escribir(
            firma.firmante,
            x,
            doc.y + px(2),
            F.reg,
            T.pequeno,
            C.secundario,
            {
              width: anchoCasilla,
              align: 'center',
            },
          );
        }
      });
      y += altos[i] + (i < filas.length - 1 ? GAP : 0);
    });
    caja.cerrar();
  };

  // --- Armado ----------------------------------------------------------------
  dibujarEncabezado();
  dibujarTablaControl();
  dibujarResumen();
  y += px(8);

  const varios = datos.envios.length > 1;
  const fotos: CampoReporte[] = [];
  const firmas: CampoReporte[] = [];
  const largos: Array<{ etiqueta: string; texto: string }> = [];

  for (const envio of datos.envios) {
    // Secciones en el orden del formulario; sin secciones, una sola.
    const grupos: Array<{ titulo: string; campos: CampoReporte[] }> = [];
    for (const campo of envio.campos) {
      if (campo.tipo === 'FOTO') {
        if (campo.imagen || campo.valor) fotos.push(campo);
        continue;
      }
      if (campo.tipo === 'FIRMA') {
        firmas.push(campo);
        continue;
      }
      // El texto largo se dibuja aparte (Observaciones), pero cuenta en su
      // sección para que el conteo coincida con el resumen.
      if (campo.tipo === 'TEXTO_LARGO' && conDato(campo)) {
        largos.push({ etiqueta: campo.etiqueta, texto: campo.valor! });
      }
      const titulo = campo.seccion?.trim() || 'Respuestas del formulario';
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.titulo === titulo) ultimo.campos.push(campo);
      else grupos.push({ titulo, campos: [campo] });
    }
    for (const grupo of grupos) {
      dibujarSeccionRespuestas(
        varios && envio.titulo
          ? `${grupo.titulo} · ${envio.titulo}`
          : grupo.titulo,
        grupo.campos,
      );
    }
  }

  if (datos.observacionesJornada?.trim()) {
    largos.push({
      etiqueta: 'Observaciones de la jornada',
      texto: datos.observacionesJornada.trim(),
    });
  }
  dibujarObservaciones(largos);
  dibujarEvidencia(fotos);
  dibujarFirmas(firmas);

  // Cierre
  asegurar(px(20));
  escribir(
    `Generado por Ruralia · ${formatearFechaHora(datos.generadoEn)} · ${totalConDato} ${
      totalConDato === 1 ? 'respuesta' : 'respuestas'
    }`,
    MARGEN_X,
    y + px(4),
    F.reg,
    T.pequeno,
    C.etiqueta,
    { width: ANCHO },
  );

  // --- 11. Pie en cada página -----------------------------------------------
  const rango = doc.bufferedPageRange();
  for (let i = 0; i < rango.count; i += 1) {
    doc.switchToPage(rango.start + i);
    const yLinea = PAGINA_ALTO - MARGEN_ABAJO + px(12);
    doc
      .save()
      .lineWidth(0.75)
      .strokeColor(C.lineaPie)
      .moveTo(MARGEN_X, yLinea)
      .lineTo(MARGEN_X + ANCHO, yLinea)
      .stroke()
      .restore();
    escribir(
      `Ruralia · Jornada ${datos.codigo}`,
      MARGEN_X,
      yLinea + px(6),
      F.reg,
      T.pequeno,
      C.etiqueta,
      {
        lineBreak: false,
      },
    );
    escribir(
      `Página ${i + 1} de ${rango.count}`,
      MARGEN_X,
      yLinea + px(6),
      F.reg,
      T.pequeno,
      C.etiqueta,
      {
        width: ANCHO,
        align: 'right',
        lineBreak: false,
      },
    );
  }

  doc.end();
  return terminado;
}

/** "Firma de quien atiende la visita" -> "Quien atiende la visita". */
export function rolFirma(etiqueta: string): string {
  const sin = etiqueta.replace(/^\s*firma\s+(de(l)?\s+)?/i, '').trim();
  if (!sin) return etiqueta;
  return sin.charAt(0).toUpperCase() + sin.slice(1);
}

function formatearFechaHora(fecha: Date): string {
  const dd = String(fecha.getDate()).padStart(2, '0');
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  const hh = String(fecha.getHours()).padStart(2, '0');
  const mi = String(fecha.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${fecha.getFullYear()} ${hh}:${mi}`;
}

// ---------------------------------------------------------------------------
// Formato de etiquetas y valores (sección 7)
// ---------------------------------------------------------------------------

const SIGLAS = new Set([
  'AT',
  'GPS',
  'PDET',
  'DANE',
  'NIT',
  'ICA',
  'UMATA',
  'ID',
  'ONG',
  'OAM',
  'ASOFE',
]);

/** Etiqueta en tipo oración si viene toda en mayúsculas; respeta siglas. */
export function etiquetaTipoOracion(etiqueta: string): string {
  const texto = etiqueta.trim();
  const letras = texto.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (!letras || letras !== letras.toUpperCase()) return texto;
  const palabras = texto.split(/(\s+)/).map((p, i) => {
    const limpia = p.replace(/[^A-Za-zÁÉÍÓÚÜÑ]/g, '');
    if (SIGLAS.has(limpia)) return p;
    const baja = p.toLocaleLowerCase('es');
    return i === 0
      ? baja.charAt(0).toLocaleUpperCase('es') + baja.slice(1)
      : baja;
  });
  return palabras.join('');
}

/** "2026-11-30" (o ISO a medianoche) -> "30/11/2026". Otros textos, tal cual. */
export function fechaDdMmAaaa(valor: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor.trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : valor;
}

/** Separador de miles "." en la parte entera; decimales tal cual vienen. */
export function numeroConMiles(valor: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(valor.trim());
  if (!m) return valor;
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${m[3] ?? ''}`;
}
