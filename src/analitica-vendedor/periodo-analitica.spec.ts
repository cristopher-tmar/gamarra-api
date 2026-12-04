import {
  calcularPeriodo,
  compararMetrica,
  fechaLocal,
  sumarDias,
} from './periodo-analitica';

describe('periodo-analitica', () => {
  it('usa el día de Lima, no el de UTC', () => {
    // 03:00 UTC del 4 de diciembre = 22:00 del 3 de diciembre en Lima.
    expect(fechaLocal(new Date('2026-12-04T03:00:00Z'))).toBe('2026-12-03');
    expect(fechaLocal(new Date('2026-12-04T05:00:00Z'))).toBe('2026-12-04');
  });

  it('suma días cruzando meses y años', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('dias=30: los últimos 30 días incluido hoy y los 30 inmediatamente anteriores', () => {
    const periodo = calcularPeriodo(30, new Date('2026-12-04T15:00:00Z'));

    expect(periodo).toEqual({
      dias: 30,
      zonaHoraria: 'America/Lima',
      desde: '2026-11-05',
      hasta: '2026-12-04',
      anteriorDesde: '2026-10-06',
      anteriorHasta: '2026-11-04',
    });
  });

  it('dias=1: hoy contra ayer', () => {
    const periodo = calcularPeriodo(1, new Date('2026-12-04T15:00:00Z'));

    expect(periodo).toMatchObject({
      desde: '2026-12-04',
      hasta: '2026-12-04',
      anteriorDesde: '2026-12-03',
      anteriorHasta: '2026-12-03',
    });
  });

  describe('compararMetrica', () => {
    it('anterior > 0: variación normal con un decimal', () => {
      expect(compararMetrica(15, 10)).toEqual({
        actual: 15,
        anterior: 10,
        variacionPorcentual: 50,
        comparable: true,
      });
      expect(compararMetrica(2, 3).variacionPorcentual).toBe(-33.3);
      expect(compararMetrica(0, 4).variacionPorcentual).toBe(-100);
    });

    it('ambos en 0: variación 0', () => {
      expect(compararMetrica(0, 0)).toEqual({
        actual: 0,
        anterior: 0,
        variacionPorcentual: 0,
        comparable: true,
      });
    });

    it('anterior 0 y actual > 0: null sin base comparable (nunca Infinity)', () => {
      expect(compararMetrica(7, 0)).toEqual({
        actual: 7,
        anterior: 0,
        variacionPorcentual: null,
        comparable: false,
      });
    });
  });
});
