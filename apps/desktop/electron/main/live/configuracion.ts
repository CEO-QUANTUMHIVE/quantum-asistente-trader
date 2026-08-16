export class FaltaMotorUrlError extends Error {
  constructor() {
    super('Falta la URL del motor de voz (variable QH_MOTOR_URL).');
    this.name = 'FaltaMotorUrlError';
  }
}

export class FaltaClaveProductoError extends Error {
  constructor() {
    super('Falta la clave de producto (variable QH_CLAVE_PRODUCTO).');
    this.name = 'FaltaClaveProductoError';
  }
}

export type ConfiguracionMotor = {
  motorUrl: string;
  claveProducto: string;
  usuario: string;
};

export function cargarConfiguracion(
  env: NodeJS.ProcessEnv = process.env,
): ConfiguracionMotor {
  const motorCompilado = typeof __QH_MOTOR_URL__ === 'string' ? __QH_MOTOR_URL__ : '';
  const claveCompilada = typeof __QH_CLAVE_PRODUCTO__ === 'string' ? __QH_CLAVE_PRODUCTO__ : '';
  const usuarioCompilado = typeof __QH_USUARIO__ === 'string' ? __QH_USUARIO__ : 'usuario';
  const motorUrl = (env.QH_MOTOR_URL ?? motorCompilado).trim();
  const claveProducto = (env.QH_CLAVE_PRODUCTO ?? claveCompilada).trim();
  const usuario = (env.QH_USUARIO ?? usuarioCompilado).trim() || 'usuario';

  if (!motorUrl) throw new FaltaMotorUrlError();
  if (!claveProducto) throw new FaltaClaveProductoError();

  return { motorUrl, claveProducto, usuario };
}
