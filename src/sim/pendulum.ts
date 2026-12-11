export const G = 9.81;

/** Hook swing angles (rad) about the rope's top, x and z planes treated independently, with their rates. */
export interface Pend { ax: number; az: number; vx: number; vz: number }

/**
 * One semi-implicit Euler step of a spherical pendulum hanging from a moving trolley.
 * trolleyAcc: world acceleration of the rope's top (m/s²); wind: force per unit mass on the bob (m/s²);
 * damping: damping ratio ζ (0.02 free swing, 0.25 when the banksman steadies the load).
 */
export function stepPendulum(p: Pend, L: number, trolleyAcc: [number, number], wind: [number, number], damping: number, dt: number): Pend {
  const w0 = Math.sqrt(G / L);
  const accX = (-G * Math.sin(p.ax) + (wind[0] - trolleyAcc[0]) * Math.cos(p.ax)) / L - 2 * damping * w0 * p.vx;
  const accZ = (-G * Math.sin(p.az) + (wind[1] - trolleyAcc[1]) * Math.cos(p.az)) / L - 2 * damping * w0 * p.vz;
  const vx = p.vx + accX * dt;
  const vz = p.vz + accZ * dt;
  return { ax: p.ax + vx * dt, az: p.az + vz * dt, vx, vz };
}
