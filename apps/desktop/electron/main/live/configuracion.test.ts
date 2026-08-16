import { describe, it, expect } from 'vitest';
import {
  cargarConfiguracion,
  FaltaMotorUrlError,
  FaltaClaveProductoError,
} from './configuracion';

describe('cargarConfiguracion', () => {
  it('lanza FaltaMotorUrlError si no hay QH_MOTOR_URL', () => {
    expect(() => cargarConfiguracion({ QH_CLAVE_PRODUCTO: 'x' })).toThrow(
      FaltaMotorUrlError,
    );
  });

  it('lanza FaltaClaveProductoError si no hay QH_CLAVE_PRODUCTO', () => {
    expect(() => cargarConfiguracion({ QH_MOTOR_URL: 'http://x' })).toThrow(
      FaltaClaveProductoError,
    );
  });

  it('devuelve los valores si ambos estan presentes', () => {
    const cfg = cargarConfiguracion({
      QH_MOTOR_URL: 'http://motor',
      QH_CLAVE_PRODUCTO: 'clave',
      QH_USUARIO: 'sergio',
    });
    expect(cfg.motorUrl).toBe('http://motor');
    expect(cfg.claveProducto).toBe('clave');
    expect(cfg.usuario).toBe('sergio');
  });

  it('usa "usuario" como default para QH_USUARIO', () => {
    const cfg = cargarConfiguracion({
      QH_MOTOR_URL: 'http://motor',
      QH_CLAVE_PRODUCTO: 'clave',
    });
    expect(cfg.usuario).toBe('usuario');
  });

  it('rechaza QH_MOTOR_URL vacio como falta', () => {
    expect(() =>
      cargarConfiguracion({ QH_MOTOR_URL: '', QH_CLAVE_PRODUCTO: 'x' }),
    ).toThrow(FaltaMotorUrlError);
  });

  it('rechaza QH_CLAVE_PRODUCTO vacio como falta', () => {
    expect(() =>
      cargarConfiguracion({ QH_MOTOR_URL: 'http://x', QH_CLAVE_PRODUCTO: '' }),
    ).toThrow(FaltaClaveProductoError);
  });
});
