import {
  calcularConfianza,
  calcularSuficiencia,
  clasificarTendencia,
  ConteoDiario,
  EntradaRecomendaciones,
  evaluarRiesgoStock,
  factoresDiaSemana,
  generarRecomendaciones,
  interesDiario,
  metricasError,
  nivelInteres,
  pendienteMinimosCuadrados,
  redondear,
  RiesgoStock,
  bloquesSemanales,
  pronosticoSemanal,
  validarRetrospectivamente,
} from './modelo-prediccion';

const conteo = (parcial: Partial<ConteoDiario> = {}): ConteoDiario => ({
  vistas: 0,
  favoritos: 0,
  favoritosEliminados: 0,
  contactos: 0,
  seleccionesBusqueda: 0,
  ...parcial,
});

/** Serie lineal a + b·t de n días. */
const lineal = (n: number, a: number, b: number) =>
  Array.from({ length: n }, (_, t) => Math.max(0, a + b * t));

const sinNaN = (valor: unknown) =>
  expect(JSON.stringify(valor)).not.toMatch(/NaN|Infinity/);

describe('interés diario', () => {
  it('usa los pesos compartidos del proyecto', () => {
    expect(interesDiario(conteo({ vistas: 1 }))).toBe(1);
    expect(interesDiario(conteo({ seleccionesBusqueda: 1 }))).toBe(3);
    expect(interesDiario(conteo({ favoritos: 1 }))).toBe(4);
    expect(interesDiario(conteo({ contactos: 1 }))).toBe(6);
  });

  it('favorito eliminado resta 2: agregar y quitar deja +2', () => {
    expect(
      interesDiario(conteo({ favoritos: 1, favoritosEliminados: 1 })),
    ).toBe(2);
  });

  it('nunca es negativo: un día solo con eliminaciones vale 0', () => {
    expect(interesDiario(conteo({ favoritosEliminados: 3 }))).toBe(0);
  });
});

describe('suficiencia de datos', () => {
  it('menos de 7 días → DATOS_INSUFICIENTES', () => {
    expect(calcularSuficiencia(6, 6).suficiencia).toBe('DATOS_INSUFICIENTES');
  });

  it('menos de 3 días con actividad → DATOS_INSUFICIENTES', () => {
    const { suficiencia, motivo } = calcularSuficiencia(40, 2);
    expect(suficiencia).toBe('DATOS_INSUFICIENTES');
    expect(motivo).toContain('2 día(s) con interacciones');
  });

  it('7 a 27 días → BASICA; 28 o más → COMPLETA', () => {
    expect(calcularSuficiencia(7, 3).suficiencia).toBe('BASICA');
    expect(calcularSuficiencia(27, 10).suficiencia).toBe('BASICA');
    expect(calcularSuficiencia(28, 10).suficiencia).toBe('COMPLETA');
  });
});

describe('tendencia', () => {
  it('serie creciente', () => {
    const r = clasificarTendencia(lineal(28, 2, 0.3));
    expect(r.tendencia).toBe('CRECIENTE');
    expect(r.cambioSemanal).toBeCloseTo(2.1, 1);
  });

  it('serie decreciente', () => {
    expect(clasificarTendencia(lineal(28, 10, -0.3)).tendencia).toBe(
      'DECRECIENTE',
    );
  });

  it('serie estable con ruido no se presenta como tendencia', () => {
    const serie = Array.from({ length: 28 }, (_, i) => (i % 2 ? 6 : 4));
    expect(clasificarTendencia(serie).tendencia).toBe('ESTABLE');
  });

  it('un cambio relativo grande pero menor a 1 punto por semana es estable', () => {
    // 0,1 → 0,5 en 28 días: +300 %, pero apenas +0,1 por semana.
    expect(clasificarTendencia(lineal(28, 0.1, 0.015)).tendencia).toBe(
      'ESTABLE',
    );
  });

  it('serie llena de ceros: estable, sin porcentaje ni NaN', () => {
    const r = clasificarTendencia(Array(28).fill(0));
    expect(r).toEqual({
      tendencia: 'ESTABLE',
      cambioSemanal: 0,
      cambioSemanalPorcentual: null,
      diasUsados: 28,
    });
  });

  it('usa solo los últimos 28 días', () => {
    const serie = [...lineal(30, 50, -1.5), ...lineal(28, 2, 0.3)];
    const r = clasificarTendencia(serie);
    expect(r.diasUsados).toBe(28);
    expect(r.tendencia).toBe('CRECIENTE');
  });

  it('pendiente por mínimos cuadrados', () => {
    expect(pendienteMinimosCuadrados([1, 2, 3, 4])).toBeCloseTo(1);
    expect(pendienteMinimosCuadrados([5])).toBe(0);
    expect(pendienteMinimosCuadrados([])).toBe(0);
  });
});

describe('pronóstico', () => {
  it('bloques semanales que terminan ayer; descarta los días sobrantes más antiguos', () => {
    expect(bloquesSemanales([9, ...Array(14).fill(1)])).toEqual([7, 7]);
    expect(bloquesSemanales(Array(6).fill(1))).toEqual([]);
  });

  it('pronóstico semanal: constante se mantiene, vacío o ceros es 0', () => {
    expect(pronosticoSemanal(Array(28).fill(3))).toBeCloseTo(21);
    expect(pronosticoSemanal([])).toBe(0);
    expect(pronosticoSemanal(Array(28).fill(0))).toBe(0);
    // Con un solo bloque devuelve ese bloque.
    expect(pronosticoSemanal(Array(7).fill(2))).toBe(14);
  });

  it('sigue la dirección de la tendencia y nunca es negativo', () => {
    const creciente = lineal(56, 1, 0.25);
    const decreciente = lineal(56, 15, -0.25);
    const ultimaSemana = (s: number[]) =>
      s.slice(-7).reduce((a, v) => a + v, 0);

    expect(pronosticoSemanal(creciente)).toBeGreaterThan(
      ultimaSemana(creciente),
    );
    expect(pronosticoSemanal(decreciente)).toBeLessThan(
      ultimaSemana(decreciente),
    );
    expect(
      pronosticoSemanal([...Array(21).fill(10), ...Array(7).fill(0)]),
    ).toBeGreaterThanOrEqual(0);
  });

  it('un pico de un solo día no mueve todo el pronóstico', () => {
    const base = Array(28).fill(5);
    const conPico = [...base.slice(0, -1), 11];

    // +6 un día = +6 en la semana × α, no +6 × 7.
    expect(pronosticoSemanal(conPico) - pronosticoSemanal(base)).toBeLessThan(
      6,
    );
  });

  it('factores por día de la semana suman 7 y solo con 56 días', () => {
    const dias = Array.from({ length: 56 }, (_, i) => i % 7);
    const serie = dias.map((d) => (d === 6 ? 14 : 2));
    const factores = factoresDiaSemana(serie, dias);

    expect(factores.reduce((s, f) => s + f, 0)).toBeCloseTo(7);
    expect(factores[6]).toBeGreaterThan(factores[0]);
    expect(factoresDiaSemana(serie.slice(0, 55), dias.slice(0, 55))).toEqual(
      Array(7).fill(1),
    );
    expect(factoresDiaSemana(Array(56).fill(0), dias)).toEqual(
      Array(7).fill(1),
    );
  });

  it('nivel de interés con los mismos cortes del resumen del administrador', () => {
    expect(nivelInteres(15)).toBe('ALTO');
    expect(nivelInteres(6)).toBe('MEDIO');
    expect(nivelInteres(5.9)).toBe('BAJO');
  });
});

describe('evaluación retrospectiva', () => {
  it('sin 28 días no hay validación', () => {
    expect(validarRetrospectivamente(Array(27).fill(1))).toBeNull();
  });

  it('separa los últimos 7 días y no los usa para entrenar', () => {
    const serie = [...Array(21).fill(2), ...Array(7).fill(9)];
    const r = validarRetrospectivamente(serie);

    // El modelo entrenado con los 21 primeros días predice 2 cada día.
    expect(r).toEqual({
      errorAbsoluto: 49,
      totalReal: 63,
      observaciones: 7,
      errorAbsolutoBase: 49,
    });
  });

  it('MAE y WAPE', () => {
    expect(metricasError(14, 70, 7)).toEqual({
      mae: 2,
      wape: 0.2,
      observaciones: 7,
    });
  });

  it('WAPE es null cuando el valor real total es 0 (nunca Infinity ni NaN)', () => {
    const m = metricasError(3, 0, 7);
    expect(m.wape).toBeNull();
    expect(m.mae).toBe(0.43);
    expect(metricasError(0, 0, 0)).toEqual({
      mae: null,
      wape: null,
      observaciones: 0,
    });
  });

  it('redondear nunca devuelve NaN, Infinity ni −0', () => {
    expect(redondear(Number.NaN)).toBe(0);
    expect(redondear(Number.POSITIVE_INFINITY)).toBe(0);
    expect(Object.is(redondear(-0.01), 0)).toBe(true);
  });
});

describe('confianza', () => {
  const validacion = (wape: number | null, mae = 1) => ({
    mae,
    wape,
    observaciones: 7,
  });

  it('BAJA con historial básico, aunque el error sea bajo', () => {
    expect(calcularConfianza('BASICA', 20, 1, validacion(0.1))).toBe('BAJA');
  });

  it('MEDIA con 28 días, continuidad y error aceptable', () => {
    expect(calcularConfianza('COMPLETA', 30, 0.5, validacion(0.5))).toBe(
      'MEDIA',
    );
  });

  it('ALTA solo con 56 días, continuidad ≥ 50 % y WAPE ≤ 0,35', () => {
    expect(calcularConfianza('COMPLETA', 56, 0.6, validacion(0.3))).toBe(
      'ALTA',
    );
    expect(calcularConfianza('COMPLETA', 55, 0.6, validacion(0.3))).toBe(
      'MEDIA',
    );
  });

  it('BAJA cuando el error es inestable o la actividad es esporádica', () => {
    expect(calcularConfianza('COMPLETA', 60, 0.6, validacion(0.9))).toBe(
      'BAJA',
    );
    expect(calcularConfianza('COMPLETA', 60, 0.1, validacion(0.2))).toBe(
      'BAJA',
    );
  });

  it('sin WAPE (validación con ceros) decide con el MAE', () => {
    expect(calcularConfianza('COMPLETA', 30, 0.3, validacion(null, 0.2))).toBe(
      'MEDIA',
    );
    expect(calcularConfianza('COMPLETA', 30, 0.3, validacion(null, 2))).toBe(
      'BAJA',
    );
  });
});

describe('riesgo comercial de stock', () => {
  const base = {
    stock: 10,
    suficiente: true,
    interesReciente: 10,
    pronostico: 10,
    nivel: 'MEDIO' as const,
    tendencia: 'ESTABLE' as const,
  };

  it.each([
    [{ stock: 0 }, 'SIN_STOCK_CON_INTERES'],
    [
      { stock: 0, suficiente: false, pronostico: null, nivel: null },
      'SIN_STOCK_CON_INTERES',
    ],
    [{ stock: 3, nivel: 'ALTO' as const }, 'INTERES_ALTO_STOCK_BAJO'],
    [{ stock: 5, tendencia: 'CRECIENTE' as const }, 'CRECIENTE_STOCK_BAJO'],
    [
      { stock: 30, tendencia: 'DECRECIENTE' as const },
      'STOCK_ALTO_INTERES_DECRECIENTE',
    ],
    [
      {
        suficiente: false,
        pronostico: null,
        nivel: null,
        tendencia: 'DATOS_INSUFICIENTES' as const,
      },
      'DATOS_INSUFICIENTES',
    ],
    [{}, 'SIN_RIESGO_DETECTADO'],
    [{ stock: 0, interesReciente: 0, pronostico: 0 }, 'SIN_RIESGO_DETECTADO'],
  ])('%j → %s', (cambios, esperado) => {
    expect(evaluarRiesgoStock({ ...base, ...cambios }).tipo).toBe(esperado);
  });

  it('no afirma ventas, unidades vendidas ni fechas de agotamiento', () => {
    const textos = [
      { stock: 0 },
      { stock: 3, nivel: 'ALTO' as const },
      { stock: 5, tendencia: 'CRECIENTE' as const },
      { stock: 30, tendencia: 'DECRECIENTE' as const },
    ].map((c) => evaluarRiesgoStock({ ...base, ...c }).descripcion);

    for (const texto of textos) {
      expect(texto).not.toMatch(
        /vend|venta|agotar[áa]|se agota el|días para agotar/i,
      );
    }
  });
});

describe('recomendaciones', () => {
  const sinRiesgo: RiesgoStock = {
    tipo: 'SIN_RIESGO_DETECTADO',
    nivel: null,
    descripcion: '',
  };
  const entrada = (
    cambios: Partial<EntradaRecomendaciones> = {},
  ): EntradaRecomendaciones => ({
    suficiente: true,
    motivoInsuficiencia: null,
    estado: true,
    stock: 10,
    tieneImagen: true,
    diasObservados: 30,
    totales: conteo({ vistas: 10, contactos: 1 }),
    interesReciente: 10,
    pronostico: 10,
    nivel: 'MEDIO',
    tendencia: 'ESTABLE',
    cambioSemanalPorcentual: 0,
    confianza: 'MEDIA',
    riesgo: sinRiesgo,
    ...cambios,
  });
  const tipos = (e: EntradaRecomendaciones) =>
    generarRecomendaciones(e).map((r) => `${r.tipo}:${r.prioridad}`);

  it('sin ninguna regla activa no inventa recomendaciones', () => {
    expect(generarRecomendaciones(entrada())).toEqual([]);
  });

  it('sin stock con interés → reposición ALTA', () => {
    expect(
      tipos(
        entrada({
          stock: 0,
          riesgo: {
            tipo: 'SIN_STOCK_CON_INTERES',
            nivel: 'ALTO',
            descripcion: 'x',
          },
        }),
      ),
    ).toEqual(['CONSIDERAR_REPOSICION:ALTA']);
  });

  it('creciente con stock bajo → reposición MEDIA', () => {
    expect(
      tipos(
        entrada({
          stock: 4,
          tendencia: 'CRECIENTE',
          riesgo: {
            tipo: 'CRECIENTE_STOCK_BAJO',
            nivel: 'MEDIO',
            descripcion: 'x',
          },
        }),
      ),
    ).toEqual(['CONSIDERAR_REPOSICION:MEDIA']);
  });

  it('stock alto con interés decreciente → revisar stock', () => {
    expect(
      tipos(
        entrada({
          stock: 40,
          tendencia: 'DECRECIENTE',
          riesgo: {
            tipo: 'STOCK_ALTO_INTERES_DECRECIENTE',
            nivel: 'MEDIO',
            descripcion: 'x',
          },
        }),
      ),
    ).toEqual(['REVISAR_STOCK:MEDIA']);
  });

  it('creciente con stock suficiente → mantener disponibilidad', () => {
    expect(tipos(entrada({ tendencia: 'CRECIENTE' }))).toEqual([
      'MANTENER_DISPONIBILIDAD:BAJA',
    ]);
  });

  it('sin fotografía → revisar fotografía (solo si el producto está activo)', () => {
    expect(tipos(entrada({ tieneImagen: false }))).toEqual([
      'REVISAR_FOTOGRAFIA_O_DESCRIPCION:MEDIA',
    ]);
    expect(tipos(entrada({ tieneImagen: false, estado: false }))).toEqual([]);
  });

  it('muchas vistas sin favoritos ni contactos → revisar fotografía o descripción', () => {
    expect(tipos(entrada({ totales: conteo({ vistas: 25 }) }))).toEqual([
      'REVISAR_FOTOGRAFIA_O_DESCRIPCION:MEDIA',
    ]);
    expect(tipos(entrada({ totales: conteo({ vistas: 19 }) }))).toEqual([]);
  });

  it('pocas vistas en 14 días con stock → aumentar visibilidad', () => {
    expect(
      tipos(
        entrada({
          suficiente: false,
          motivoInsuficiencia: 'm',
          diasObservados: 20,
          totales: conteo({ vistas: 2 }),
        }),
      ),
    ).toEqual(['AUMENTAR_VISIBILIDAD:BAJA']);
    expect(
      tipos(entrada({ diasObservados: 10, totales: conteo({ vistas: 2 }) })),
    ).toEqual([]);
  });

  it('confianza baja sin otra regla → observar', () => {
    expect(tipos(entrada({ confianza: 'BAJA' }))).toEqual(['OBSERVAR:BAJA']);
  });

  it('datos insuficientes → recomendación informativa con el motivo', () => {
    const [r] = generarRecomendaciones(
      entrada({
        suficiente: false,
        motivoInsuficiencia:
          'Hay 3 día(s) de historial; se necesitan al menos 7.',
        diasObservados: 3,
        pronostico: null,
        nivel: null,
        confianza: null,
        tendencia: 'DATOS_INSUFICIENTES',
      }),
    );

    expect(r.tipo).toBe('DATOS_INSUFICIENTES');
    expect(r.motivo).toContain('Hay 3 día(s)');
  });

  it('cada recomendación trae motivo, evidencia y limitación sin NaN', () => {
    const lista = generarRecomendaciones(
      entrada({
        stock: 0,
        tieneImagen: false,
        riesgo: {
          tipo: 'SIN_STOCK_CON_INTERES',
          nivel: 'ALTO',
          descripcion: 'x',
        },
      }),
    );

    expect(lista.length).toBe(2);
    for (const r of lista) {
      expect(r.motivo.length).toBeGreaterThan(0);
      expect(r.evidencia.length).toBeGreaterThan(0);
      expect(r.limitacion.length).toBeGreaterThan(0);
      sinNaN(r);
    }
  });
});
