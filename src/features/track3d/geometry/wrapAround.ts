/** The copy of `value`, repeated every `period`, that lies closest to `centre`. */
export function wrapAround(value: number, centre: number, period: number): number {
  return value + Math.round((centre - value) / period) * period;
}
